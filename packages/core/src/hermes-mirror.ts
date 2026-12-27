import { managementImages } from './management-messages.js'
import { z } from 'zod'
import type { Room, MatrixEvent } from 'matrix-js-sdk'
import type { HeardMessage } from './client.js'

// Older connectors included Liven prompts and Hermes cache paths in user rows. The source
// event can arrive after the mirror, or be outside the loaded history.
function mirrorBody(role: string, text: string, original?: HeardMessage) {
  if (role !== 'user') return text
  if (original?.images?.length || original?.image) return original.body
  // Hermes saves the injected compact card or on-demand fields with the owner turn.
  // Anchor on the generated header so ordinary mentions of "Owner message:" survive.
  text = text.replace(
    /^\s*Liven character reference(?: \(voice and background only\):\r?\n|: )[\s\S]*?\r?\n\r?\nOwner message:\r?\n/,
    '',
  )
  if (!text.includes('[Image attached at:')) return text
  const lines = text.split(/\r?\n/)
  const isPath = (line: string) =>
    /^\[Image attached at: (?:\/|[A-Za-z]:[\\/]).+\]$/.test(line.trim())
  if (!lines.some(isPath)) return text
  return (
    lines
      .filter((line) => !isPath(line) && line.trim() !== '[screenshot]')
      .join('\n')
      .trim() || 'Image'
  )
}

const commitSchema = z.object({
  version: z.literal(1),
  commit: z.literal(true),
  session: z.string().min(1).max(500),
  epoch: z.number().int().positive(),
  startedAt: z.number().positive(),
  total: z.number().int().nonnegative(),
  recent: z.boolean().optional(),
  rows: z
    .array(
      z.object({
        rowId: z.string().min(1).max(200),
        role: z.enum(['user', 'assistant']),
        timestamp: z.number().nonnegative(),
        text: z.string().max(36000),
        images: z.array(z.unknown()).max(4).optional(),
        replyDigest: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
        sourceEventIds: z.array(z.string().min(1).max(255)).max(100),
      }),
    )
    .max(100)
    .optional(),
})

// A v2 commit orders immutable slots. Never expand an untrusted range
// into an array of the advertised size. Only map actually loaded parts.
const windowCommit = commitSchema
  .pick({ session: true, startedAt: true, total: true, epoch: true, commit: true })
  .extend({
    version: z.literal(2),
    revision: z.number().int().positive(),
    ranges: z
      .array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()]))
      .max(6000),
  })
  .refine((c) => c.ranges.reduce((n, [, count]) => n + count, 0) === c.total)
const windowBatch = commitSchema.pick({ session: true, startedAt: true }).extend({
  version: z.literal(2),
  batch: z.array(z.record(z.string(), z.unknown())).min(1).max(80),
})

const receiptPart = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  version: z.literal(1),
  session: z.string().min(1).max(500),
  sourceEventId: z.string().min(1).max(255),
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive().max(500_000),
})

// Hermes stores this runtime instruction with the user role and strips its internal metadata.
const iterationLimitPrompt =
  "You've reached the maximum number of tool-calling iterations allowed. Please provide a final response " +
  "summarizing what you've found and accomplished so far, without calling any more tools."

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
  since = 0,
): HeardMessage[] | null {
  const pair = hermesMirrorPartner(room)
  if (!pair) return null
  const commits: (z.infer<typeof commitSchema> & {
    ranges?: [number, number][]
    revision?: number
    eventId: string
    receiptTs: number
  })[] = []
  const valid: {
    event: MatrixEvent
    part?: Record<string, unknown>
    row: z.infer<typeof hermesMirrorSchema>
  }[] = []
  for (const event of events) {
    if (
      event.getType() !== 'au.heard.hermes.mirror' ||
      event.getSender() !== pair.bot ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      continue
    const content = event.getContent()
    if (content?.version === 2) {
      if (content.commit === true) {
        const c = windowCommit.safeParse(content)
        if (c.success)
          commits.push({ ...c.data, version: 1, eventId: event.getId()!, receiptTs: event.getTs() })
      } else {
        const batch = windowBatch.safeParse(content)
        if (batch.success)
          for (const part of batch.data.batch) {
            const row = hermesMirrorSchema.safeParse({
              ...part,
              session: batch.data.session,
              startedAt: batch.data.startedAt,
              epoch: 1,
              version: 1,
            })
            if (row.success && row.data.timestamp >= since)
              valid.push({ event, row: row.data, part })
          }
      }
      continue
    }
    const commit = content?.commit === true ? commitSchema.safeParse(content) : null
    if (commit?.success) {
      commits.push({ ...commit.data, eventId: event.getId()!, receiptTs: event.getTs() })
      continue
    }
    if (since && typeof content?.timestamp === 'number' && content.timestamp < since) continue
    const parsed = hermesMirrorSchema.safeParse(content)
    if (parsed.success) valid.push({ event, row: parsed.data })
  }
  if (!commits.length) return null
  const ordinaryById = new Map(ordinary.map((message) => [message.eventId, message]))
  type Item = { message: HeardMessage; key: string; sources: string[]; replyDigest?: string }
  const decode = (group: typeof valid): Item | null => {
    if (!group.length || group[0]!.row.kind === 'activity') return null
    const first = group[0]!
    const row = first.row
    let body = row.text
    let imagePart = first
    // Most messages fit in one validated part. Only assemble chunks for split or repeated rows.
    if (group.length !== 1 || row.parts !== 1) {
      const parts = new Map(group.map((item) => [item.row.part, item]))
      if (
        parts.size !== row.parts ||
        group.some(
          (item) =>
            item.row.rowId !== row.rowId ||
            item.row.session !== row.session ||
            item.row.parts !== row.parts ||
            item.row.role !== row.role,
        )
      )
        return null
      imagePart = parts.get(0)!
      body = [...parts]
        .sort(([a], [b]) => a - b)
        .map(([, item]) => item.row.text)
        .join('')
    }
    const images = managementImages(imagePart.part ?? imagePart.event.getContent())
    const original =
      row.role === 'user'
        ? row.sourceEventIds.map((id) => ordinaryById.get(id)).find(Boolean)
        : undefined
    const key = JSON.stringify([row.session, row.rowId, row.role])
    return {
      key,
      sources: row.sourceEventIds,
      message: {
        roomId: room.roomId,
        eventId: first.event.getId()!,
        receiptTs: first.event.getTs(),
        sender: row.role === 'user' ? pair.owner : pair.bot,
        body: mirrorBody(row.role, body, original),
        ts: row.timestamp,
        wasEncrypted: true,
        hermesMirror: true,
        hermesMirrorId: key,
        ...(images ? { images } : original?.images ? { images: original.images } : {}),
        ...(original?.image ? { image: original.image } : {}),
      },
    }
  }
  const complete = commits.filter(
    (commit) => !commit.recent || commit.rows?.length === commit.total,
  )
  const newest = complete.reduce<(typeof commits)[number] | undefined>(
    (latest, commit) => (!latest || commit.epoch > latest.epoch ? commit : latest),
    undefined,
  )
  if (!newest) return null
  const current = complete.filter((commit) => commit.session === newest.session)
  const historicalCommits = current.filter((commit) => !commit.recent)
  const epoch = Math.max(0, ...historicalCommits.map((commit) => commit.epoch))
  const manifest = historicalCommits
    .filter((c) => c.epoch === epoch && c.ranges)
    .sort((a, b) => b.revision! - a.revision!)[0]
  const groups = new Map<number, typeof valid>()
  for (const part of valid) {
    const row = part.row
    if (row.session !== newest.session) continue
    if (
      manifest
        ? !part.part || row.startedAt !== manifest.startedAt
        : part.part || row.epoch !== epoch
    )
      continue
    const group = groups.get(row.index) ?? []
    group.push(part)
    groups.set(row.index, group)
  }
  const sorted = [...groups].sort(([a], [b]) => a - b)
  const ordered: typeof sorted = []
  if (manifest) {
    const used = new Set<number>()
    for (const [start, count] of manifest.ranges!) {
      let low = 0,
        high = sorted.length
      while (low < high) {
        const mid = (low + high) >>> 1
        if (sorted[mid]![0] < start) low = mid + 1
        else high = mid
      }
      while (low < sorted.length && sorted[low]![0] < start + count) {
        const entry = sorted[low++]!
        if (used.has(entry[0])) return null
        used.add(entry[0])
        ordered.push(entry)
      }
    }
  }
  const history = (manifest ? ordered : sorted).flatMap(([, group]) => {
    const item = decode(group)
    return item ? [item] : []
  })
  // Recent commits are bounded suffixes. Keep rows that scroll out of the next
  // window, but replace its overlap so corrected or removed rows do not linger.
  const snapshots = current
    .filter((c) => c.recent && c.epoch >= epoch)
    .sort((a, b) => a.epoch - b.epoch)
  type SnapshotRow = NonNullable<(typeof commits)[number]['rows']>[number]
  const recent = new Map<string, { row: SnapshotRow; commit: (typeof commits)[number] }>()
  for (const commit of snapshots) {
    const rows = commit.rows!
    const overlap = rows.find((row) => recent.has(row.rowId))
    if (overlap) {
      let replacing = false
      for (const id of recent.keys()) {
        if (id === overlap.rowId) replacing = true
        if (replacing) recent.delete(id)
      }
    }
    for (const row of rows) if (row.timestamp >= since) recent.set(row.rowId, { row, commit })
  }
  const historyKeys = new Map<string, number>()
  if (recent.size) history.forEach((item, index) => historyKeys.set(item.key, index))
  // Anchor the recent suffix to the first historical row it overlaps. A client
  // may decrypt these chunks in any order.
  const snapshotKey = (row: SnapshotRow) => JSON.stringify([newest.session, row.rowId, row.role])
  let historyIndex = history.length
  for (const { row } of recent.values()) {
    const index = historyKeys.get(snapshotKey(row))
    if (index !== undefined) {
      historyIndex = index
      break
    }
  }
  const items = history.slice(0, historyIndex)
  for (const { row, commit: recentCommit } of recent.values()) {
    const key = snapshotKey(row)
    const original =
      row.role === 'user'
        ? row.sourceEventIds.map((id) => ordinaryById.get(id)).find(Boolean)
        : undefined
    const images = managementImages(row) ?? original?.images
    const item: Item = {
      key,
      replyDigest: row.replyDigest,
      sources: row.sourceEventIds,
      message: {
        roomId: room.roomId,
        eventId: recentCommit.eventId,
        receiptTs: recentCommit.receiptTs,
        ...(row.role === 'assistant' &&
        !row.text &&
        images?.length &&
        /^preview-[a-f0-9]{64}$/.test(row.rowId)
          ? { hermesPhotoPreviewSession: newest.session }
          : {}),
        hermesMirrorId: key,
        hermesMirror: true,
        wasEncrypted: true,
        sender: row.role === 'user' ? pair.owner : pair.bot,
        body: mirrorBody(row.role, row.text, original),
        ts: row.timestamp,
        ...(images ? { images } : {}),
        ...(original?.image ? { image: original.image } : {}),
      },
    }
    const index = historyKeys.get(key)
    if (index === undefined) {
      items.push(item)
    } else if (index >= historyIndex) {
      items.push(...history.slice(historyIndex, index))
      items.push(
        item.message.body.includes('[Long reply: full text is available in Hermes Desktop')
          ? history[index]!
          : item,
      )
      historyIndex = index + 1
    }
  }
  items.push(...history.slice(historyIndex))
  const startedAt = Math.min(...current.map((commit) => commit.startedAt))
  const visibleItems = items.filter(
    ({ message, sources }) =>
      message.sender !== pair.owner ||
      sources.length > 0 ||
      message.body.trim() !== iterationLimitPrompt,
  )
  // An assistant reply references its request too. Only a visible owner echo
  // can replace the original outgoing message.
  const sources = new Set(
    visibleItems
      .filter((item) => item.message.sender === pair.owner)
      .flatMap((item) => item.sources),
  )
  // A completed reply may have reached Matrix before its delayed transcript row.
  // Absorb only authenticated parts matching the same request, session and answer.
  const answers = new Map<string, Item[]>()
  for (const item of visibleItems) {
    if (item.message.sender !== pair.bot) continue
    for (const source of item.sources) {
      const texts = answers.get(source) ?? []
      texts.push(item)
      answers.set(source, texts)
    }
  }
  for (const event of events) {
    if (
      event.getType() !== 'm.room.message' ||
      event.getSender() !== pair.bot ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      continue
    const content = event.getContent()
    if (!content['au.heard.hermes.receipt']) continue
    const part = receiptPart.safeParse(content['au.heard.hermes.receipt'])
    if (
      !part.success ||
      part.data.session !== newest.session ||
      typeof content.body !== 'string' ||
      !content.body
    )
      continue
    if (
      answers.get(part.data.sourceEventId)?.some((item) => {
        if (item.replyDigest === part.data.digest) return true
        const text = item.message.body.trim()
        return (
          text.length === part.data.length &&
          part.data.offset < text.length &&
          text.startsWith(content.body, part.data.offset)
        )
      })
    )
      sources.add(event.getId()!)
  }
  const mirrored = visibleItems.map((item) => item.message)
  // Old copied posts remain accessible in the original Heard history. New pending owner
  // messages and control replies stay visible until the authoritative transcript absorbs them.
  const pending = ordinary.filter(
    (m) =>
      !sources.has(m.eventId) &&
      (m.ts >= startedAt || m.sendState === 'failed' || m.sendState === 'sending'),
  )
  const result = [...mirrored]
  for (const message of pending) {
    const next = result.findIndex((row) => row.ts > message.ts)
    result.splice(next < 0 ? result.length : next, 0, message)
  }
  return result
}

/** A recent snapshot carries complete reply rows even before the full import catches up. */
export function hasHermesReplyTo(events: MatrixEvent[], bot: string, sourceId: string): boolean {
  return events.some((event) => {
    if (
      event.getType() !== 'au.heard.hermes.mirror' ||
      event.getSender() !== bot ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      return false
    const content = event.getContent()
    if (content.recent !== true || content.commit !== true) return false
    const commit = commitSchema.safeParse(content)
    return (
      commit.success &&
      commit.data.recent === true &&
      commit.data.rows?.length === commit.data.total &&
      commit.data.rows.some(
        (row) => row.role === 'assistant' && row.sourceEventIds.includes(sourceId),
      )
    )
  })
}

export const hermesLiveSchema = z.object({
  version: z.literal(1),
  session: z.string().min(1).max(500),
  text: z.string().max(16000),
  active: z.boolean(),
  phase: z.enum(['working', 'replying', 'tool', 'approval', 'input', 'saving']),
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
    (parsed.data.active || Boolean(parsed.data.text)) &&
    parsed.data.expiresAt > now &&
    parsed.data.expiresAt <= now + 20000
    ? parsed.data
    : null
}
