import { hermesLive, hermesMirrorPartner } from './hermes-mirror.js'
import { managementChannel } from './management-channel.js'
import { z } from 'zod'
import type { Room, MatrixClient } from 'matrix-js-sdk'

export const managementControlsSchema = z.object({
  version: z.literal(1),
  expiresAt: z.number().int().positive(),
  session: z
    .object({
      id: z.string().min(1).max(500),
      model: z.string().max(200).optional(),
      dedicated: z.boolean().default(false),
      canStartFresh: z.boolean(),
      resetMode: z.literal('in_place').optional(),
      mirror: z
        .object({
          status: z.enum(['syncing', 'live', 'stale']),
          lastSyncedAt: z.number().nonnegative(),
        })
        .optional(),
      reset: z
        .object({
          requestId: z.string().min(1).max(500),
          status: z.enum(['completed', 'uncertain', 'failed']),
        })
        .optional(),
      context: z
        .object({
          used: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          limit: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        })
        .optional(),
    })
    .optional(),
  commands: z
    .array(
      z.object({
        name: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        description: z.string().max(300),
      }),
    )
    .max(300),
  questions: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        generation: z.number().int().nonnegative(),
        question: z.string().min(1).max(16000),
        choices: z.array(z.string().min(1).max(4000)).max(50),
        multiSelect: z.boolean(),
      }),
    )
    .max(20)
    .optional(),
  approvals: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        generation: z.number().int().nonnegative(),
        description: z.string().max(4000),
        choices: z.array(z.enum(['once', 'deny'])).max(2),
      }),
    )
    .max(20),
})
export type ManagementControls = z.infer<typeof managementControlsSchema>

/** Only fresh encrypted snapshots from the bound partner in the owner's two-person room. */
export function managementControls(
  room: Room,
  owner: string,
  now = Date.now(),
  channel?: Room | null,
): ManagementControls | null {
  const meta = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
  if (meta?.version !== 1 || meta.owner !== owner || !room.hasEncryptionStateEvent()) return null
  const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    members.length !== 2 ||
    members.some((m) => m.membership !== 'join') ||
    !members.some((m) => m.userId === owner)
  )
    return null
  const partner = members.find((m) => m.userId !== owner)!.userId
  const event = [...(channel ?? room).getLiveTimeline().getEvents()]
    .reverse()
    .find(
      (e) =>
        e.getType() === 'au.heard.management.controls' &&
        e.getSender() === partner &&
        e.isEncrypted() &&
        !e.isDecryptionFailure() &&
        !e.isRedacted(),
    )
  if (!event || event.getTs() > now + 10_000 || event.getTs() < now - 60_000) return null
  const parsed = managementControlsSchema.safeParse(event.getContent())
  return parsed.success && parsed.data.expiresAt > now && parsed.data.expiresAt <= now + 70_000
    ? parsed.data
    : null
}

/** A live connector can deliver chat while Hermes is still refreshing its command catalog. */
export function managementAgentOnline(
  room: Room,
  owner: string,
  now: number,
  channel?: Room | null,
) {
  const pair = hermesMirrorPartner(room)
  if (!pair || pair.owner !== owner) return false
  if (managementControls(room, owner, now, channel) || (channel && hermesLive(room, channel, now)))
    return true

  const events = room.getLiveTimeline().getEvents()
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!
    const age = now - event.getTs()
    if (
      age < -10_000 ||
      age >= 60_000 ||
      event.getSender() !== pair.bot ||
      !event.isEncrypted() ||
      event.isRedacted() ||
      event.isDecryptionFailure()
    )
      continue
    const content = event.getContent()
    if (event.getType() === 'm.room.message' && content.msgtype === 'm.text') return true
    // Recent snapshots are published after a successful read of the current Bot Chat.
    // The observation time excludes delayed replays and ordinary historical backfill.
    if (
      event.getType() === 'au.heard.hermes.mirror' &&
      content.version === 1 &&
      content.recent === true &&
      content.commit === true &&
      typeof content.epoch === 'number' &&
      content.epoch > now - 60_000 &&
      content.epoch <= now + 10_000
    )
      return true
  }
  return false
}

/** Ciphertext can establish a local display problem without implying model progress. */
export function managementConnectionStatus(
  room: Room,
  owner: string,
  now: number,
  channel?: Room | null,
) {
  if (managementAgentOnline(room, owner, now, channel)) return 'online'
  const pair = hermesMirrorPartner(room)
  if (!pair || pair.owner !== owner) return 'unknown'
  const unreadable = (source: Room) =>
    source
      .getLiveTimeline()
      .getEvents()
      .some(
        (event) =>
          event.getTs() > now - 60_000 &&
          event.getTs() <= now + 10_000 &&
          event.getSender() === pair.bot &&
          event.isEncrypted() &&
          !event.isRedacted() &&
          event.isDecryptionFailure(),
      )
  return unreadable(room) || (channel && unreadable(channel)) ? 'decryption' : 'offline'
}

export const managementApprovalSchema = z.object({
  sessionId: z.string().min(1).max(500).optional(),
  id: z.string().min(1).max(200),
  generation: z.number().int().nonnegative(),
  choice: z.enum(['once', 'deny']),
})
export async function sendManagementApproval(
  client: MatrixClient,
  roomId: string,
  input: z.infer<typeof managementApprovalSchema>,
) {
  const action = managementApprovalSchema.parse(input)
  const room = client.getRoom(roomId)
  const owner = client.getUserId()
  const controls =
    room && owner
      ? managementControls(room, owner, Date.now(), managementChannel(client, room, owner))
      : null
  const pending =
    !action.sessionId || controls?.session?.id === action.sessionId
      ? controls?.approvals.find(
          (p) =>
            p.id === action.id &&
            p.generation === action.generation &&
            p.choices.includes(action.choice),
        )
      : null
  if (!pending) throw new Error('This approval is no longer available.')
  await client.sendMessage(roomId, {
    msgtype: 'm.text',
    body: action.choice === 'once' ? 'Approve once' : 'Decline',
    'au.heard.approval': action,
  } as never)
}

export async function startManagementSession(
  client: MatrixClient,
  roomId: string,
  expectedSession: string,
  summary: string,
) {
  const action = z
    .object({
      expectedSession: z.string().min(1).max(500),
      summary: z.string().trim().max(4000),
    })
    .parse({ expectedSession, summary })
  const room = client.getRoom(roomId)
  const owner = client.getUserId()
  const session =
    room && owner
      ? managementControls(room, owner, Date.now(), managementChannel(client, room, owner))?.session
      : null
  if (
    !session?.canStartFresh ||
    session.resetMode !== 'in_place' ||
    session.id !== action.expectedSession
  )
    throw new Error('Session controls changed. Reopen the profile and try again.')
  const sent = await client.sendMessage(roomId, {
    msgtype: 'm.text',
    body: action.summary
      ? `Start fresh with this handover:\n\n${action.summary}`
      : 'Reset Hermes context',
    'au.heard.session': action,
  } as never)
  return sent.event_id
}

export const managementAnswerSchema = z.object({
  sessionId: z.string().min(1).max(500),
  id: z.string().min(1).max(200),
  generation: z.number().int().nonnegative(),
  answer: z.string().trim().max(16000),
})
export async function sendManagementAnswer(
  client: MatrixClient,
  roomId: string,
  input: z.infer<typeof managementAnswerSchema>,
) {
  const action = managementAnswerSchema.parse(input)
  const room = client.getRoom(roomId)
  const owner = client.getUserId()
  const controls =
    room && owner
      ? managementControls(room, owner, Date.now(), managementChannel(client, room, owner))
      : null
  if (
    controls?.session?.id !== action.sessionId ||
    !controls.questions?.some((p) => p.id === action.id && p.generation === action.generation)
  )
    throw new Error('This question is no longer available.')
  await client.sendMessage(roomId, {
    msgtype: 'm.text',
    body: action.answer || 'Skip question',
    'au.heard.approval': action,
  } as never)
}
