import { managementImages } from './management-messages.js'
import { z } from 'zod'
import type { Room, MatrixEvent } from 'matrix-js-sdk'
import type { HeardMessage } from './client.js'

const commitSchema = z.object({
  version: z.literal(1),
  commit: z.literal(true),
  session: z.string().min(1).max(500),
  epoch: z.number().int().positive(),
  startedAt: z.number().positive(),
  total: z.number().int().nonnegative(),
})

export const hermesMirrorSchema = z
  .object({
    version: z.literal(1),
    session: z.string().min(1).max(500),
    epoch: z.number().int().positive(),
    index: z.number().int().nonnegative(),
    startedAt: z.number().positive(),
    rowId: z.string().min(1).max(200),
    role: z.enum(['user', 'assistant']),
    timestamp: z.number().nonnegative(),
    kind: z.literal('activity').optional(),
    text: z.string().max(12000),
    part: z.number().int().min(0).max(99),
    parts: z.number().int().min(1).max(100),
    sourceEventIds: z.array(z.string().min(1).max(255)).max(100),
  })
  .refine((row) => row.part < row.parts)

export function hermesMirrorPartner(room: Room): { owner: string; bot: string } | null {
  const meta = room.currentState?.getStateEvents('au.heard.management', '')?.getContent()
  if (meta?.version !== 1 || typeof meta.owner !== 'string' || !room.hasEncryptionStateEvent())
    return null
  const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    members.length !== 2 ||
    members.some((m) => m.membership !== 'join') ||
    !members.some((m) => m.userId === meta.owner)
  )
    return null
  return { owner: meta.owner, bot: members.find((m) => m.userId !== meta.owner)!.userId }
}

/** Trust roles/order only inside this owner's encrypted, bound private management room. */
export function projectHermesMirror(
  room: Room,
  events: MatrixEvent[],
  ordinary: HeardMessage[],
): HeardMessage[] | null {
  const pair = hermesMirrorPartner(room)
  if (!pair) return null
  const commits: z.infer<typeof commitSchema>[] = []
  const valid = events.flatMap((event) => {
    if (
      event.getType() !== 'au.heard.hermes.mirror' ||
      event.getSender() !== pair.bot ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      return []
    const commit = commitSchema.safeParse(event.getContent())
    if (commit.success) {
      commits.push(commit.data)
      return []
    }
    const parsed = hermesMirrorSchema.safeParse(event.getContent())
    return parsed.success ? [{ event, row: parsed.data }] : []
  })
  if (!commits.length) return null
  const epoch = Math.max(...commits.map((commit) => commit.epoch))
  const generation = valid.filter(({ row }) => row.epoch === epoch)
  const startedAt = Math.min(...commits.filter((c) => c.epoch === epoch).map((c) => c.startedAt))
  const sources = new Set<string>()
  const groups = new Map<number, typeof valid>()
  for (const part of generation) {
    const group = groups.get(part.row.index) ?? []
    group.push(part)
    groups.set(part.row.index, group)
  }
  const ordinaryById = new Map(ordinary.map((message) => [message.eventId, message]))
  const mirrored: HeardMessage[] = []
  for (const [, group] of [...groups].sort(([a], [b]) => a - b)) {
    const first = group[0]!
    const parts = new Map(group.map((item) => [item.row.part, item]))
    if (
      parts.size !== first.row.parts ||
      group.some(
        ({ row }) =>
          row.rowId !== first.row.rowId ||
          row.session !== first.row.session ||
          row.parts !== first.row.parts ||
          row.role !== first.row.role,
      )
    )
      continue
    const row = first.row
    const images = managementImages(parts.get(0)!.event.getContent())
    row.sourceEventIds.forEach((id) => sources.add(id))
    const original =
      row.role === 'user'
        ? row.sourceEventIds.map((id) => ordinaryById.get(id)).find(Boolean)
        : undefined
    mirrored.push({
      roomId: room.roomId,
      eventId: first.event.getId()!,
      sender: row.role === 'user' ? pair.owner : pair.bot,
      body: [...parts]
        .sort(([a], [b]) => a - b)
        .map(([, item]) => item.row.text)
        .join(''),
      ts: row.timestamp,
      wasEncrypted: true,
      hermesMirror: true,
      ...(row.kind ? { hermesActivity: true } : {}),
      // Preserve encrypted Heard-originated attachments with the corresponding canonical row.
      ...(images ? { images } : original?.images ? { images: original.images } : {}),
      ...(original?.image ? { image: original.image } : {}),
    })
  }
  // Old copied posts remain accessible in the original Heard history. New pending owner
  // messages and control replies stay visible until the authoritative transcript absorbs them.
  const pending = ordinary.filter(
    (m) =>
      !sources.has(m.eventId) &&
      (m.ts >= startedAt || m.sendState === 'failed' || m.sendState === 'sending'),
  )
  const result = [...mirrored]
  for (const message of pending) {
    if (message.sender === pair.owner) {
      result.push(message)
      continue
    }
    const next = result.findIndex((row) => row.ts > message.ts)
    result.splice(next < 0 ? result.length : next, 0, message)
  }
  return result
}

export const hermesLiveSchema = z.object({
  version: z.literal(1),
  session: z.string().min(1).max(500),
  text: z.string().max(16000),
  active: z.boolean(),
  phase: z.enum(['working', 'replying', 'tool', 'approval', 'input']),
  expiresAt: z.number().positive(),
})
export type HermesLive = z.infer<typeof hermesLiveSchema>
export function hermesLive(room: Room, channel: Room, now = Date.now()): HermesLive | null {
  const pair = hermesMirrorPartner(room)
  if (!pair || !channel.hasEncryptionStateEvent()) return null
  const link = room.currentState.getStateEvents('au.heard.management.channel', '')
  const reverse = channel.currentState.getStateEvents('au.heard.management.channel', '')
  const channelPair = hermesMirrorPartner(channel)
  if (
    link?.getSender() !== pair.bot ||
    link.getContent()?.roomId !== channel.roomId ||
    reverse?.getSender() !== pair.bot ||
    reverse.getContent()?.conversationId !== room.roomId ||
    channelPair?.owner !== pair.owner ||
    channelPair.bot !== pair.bot
  )
    return null
  const event = [...channel.getLiveTimeline().getEvents()]
    .reverse()
    .find(
      (event) =>
        event.getType() === 'au.heard.hermes.live' &&
        event.getSender() === pair.bot &&
        event.isEncrypted() &&
        !event.isDecryptionFailure() &&
        !event.isRedacted(),
    )
  if (!event || event.getTs() > now + 10000 || event.getTs() < now - 20000) return null
  const parsed = hermesLiveSchema.safeParse(event.getContent())
  return parsed.success &&
    parsed.data.active &&
    parsed.data.expiresAt > now &&
    parsed.data.expiresAt <= now + 20000
    ? parsed.data
    : null
}
