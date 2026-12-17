import { hasHermesReplyTo } from './hermes-mirror.js'
import { z } from 'zod'
import { ReceiptType, type Room } from 'matrix-js-sdk'

export const MANAGEMENT_PROGRESS_EVENT = 'au.heard.management.progress'
export const managementProgressSchema = z.object({
  version: z.literal(1),
  sourceEventId: z.string().min(1).max(255),
  phase: z.enum([
    'preparing',
    'received',
    'queued',
    'working',
    'searching',
    'reading',
    'tool',
    'approval',
    'input',
    'replying',
    'reconnecting',
    'uncertain',
    'done',
  ]),
  expiresAt: z.number().int().positive(),
})
export type ManagementPhase = z.infer<typeof managementProgressSchema>['phase']
export const MANAGEMENT_PHASE_LABELS: Record<ManagementPhase | 'stale' | 'waiting', string> = {
  preparing: 'Preparing images…',
  waiting: 'Waiting for the local connector…',
  received: 'Queued for your agent…',
  queued: 'Queued for your agent…',
  working: 'Your agent is working…',
  searching: 'Your agent is searching…',
  reading: 'Your agent is reading…',
  tool: 'Your agent is using a tool…',
  approval: 'Waiting for approval · open your harness to continue',
  input: 'Waiting for your input · open your harness to continue',
  replying: 'Your agent is writing a reply…',
  reconnecting: 'Reconnecting to your agent · your request is saved',
  uncertain: 'Execution status is uncertain · check your harness before retrying',
  stale: 'No recent update · the local connector may be offline',
  done: 'Completed',
}

/** Progress is trusted only from the other member of this owner's private control room. */
export function managementProgress(
  room: Room,
  owner: string,
  now = Date.now(),
  channel?: Room | null,
) {
  const metadata = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
  if (metadata?.version !== 1 || metadata.owner !== owner || !room.hasEncryptionStateEvent())
    return null
  const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (members.length !== 2 || members.some((m) => m.membership !== 'join')) return null
  if (!members.some((m) => m.userId === owner)) return null
  const partner = members.find((m) => m.userId !== owner)!.userId
  const events = room.getLiveTimeline().getEvents()
  let source: (typeof events)[number] | undefined
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]!
    if (
      event.getSender() === owner &&
      event.getType() === 'm.room.message' &&
      !event.isDecryptionFailure() &&
      !event.isRedacted() &&
      ['m.text', 'm.image'].includes(String(event.getContent().msgtype)) &&
      !event.getContent()['m.relates_to']
    ) {
      source = event
      break
    }
  }
  if (!source || source.getId()?.startsWith('~')) return null
  const candidates = (channel ?? room).getLiveTimeline().getEvents()
  for (let i = candidates.length - 1; i >= 0; i--) {
    const event = candidates[i]!
    if (
      event.getType() !== MANAGEMENT_PROGRESS_EVENT ||
      event.getSender() !== partner ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      continue
    const parsed = managementProgressSchema.safeParse(event.getContent())
    if (!parsed.success || parsed.data.sourceEventId !== source.getId()) continue
    if (parsed.data.phase === 'done') return null
    const stale =
      parsed.data.expiresAt < now || event.getTs() < now - 60_000 || event.getTs() > now + 10_000
    if (stale && hasHermesReplyTo(events, partner, source.getId()!)) return null
    return { phase: stale ? ('stale' as const) : parsed.data.phase, startedAt: source.getTs() }
  }
  // Legacy replies only apply when this request has no correlated progress.
  const sourceTs = source.getTs()
  // A final answer clears the indicator even if its trailing progress event was lost.
  const answer = events.some(
    (event) =>
      event.getSender() === partner &&
      event.getType() === 'm.room.message' &&
      event.isEncrypted() &&
      !event.isDecryptionFailure() &&
      event.getTs() >= sourceTs &&
      event.getContent().msgtype === 'm.text' &&
      !['Queued in Hermes.', 'Working in Hermes.'].includes(String(event.getContent().body)),
  )
  if (answer || hasHermesReplyTo(events, partner, source.getId()!)) return null
  return {
    phase: now - source.getTs() > 45_000 ? ('stale' as const) : ('waiting' as const),
    startedAt: source.getTs(),
  }
}

/** Delivery to Hermes, not the Matrix server or the local connector. */
export function managementMessageStatus(
  room: Room,
  owner: string,
  sourceEventId: string,
  channel?: Room | null,
) {
  const metadata = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
  const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    metadata?.version !== 1 ||
    metadata.owner !== owner ||
    !room.hasEncryptionStateEvent() ||
    members.length !== 2 ||
    members.some((m) => m.membership !== 'join') ||
    !members.some((m) => m.userId === owner)
  )
    return null
  const partner = members.find((m) => m.userId !== owner)!.userId
  let accepted = false
  let received = false
  let responseStarted = false
  let finished = false
  // The connector acknowledges the source in the conversation when Hermes starts replying.
  // This receipt survives even when the separate progress channel has not loaded its history.
  // Match the exact event (or known ordering), never just a later message's timestamp: another
  // request can reply while this one is still queued.
  const receipt = room.getReadReceiptForUserId(partner, true, ReceiptType.Read)
  if (
    !sourceEventId.startsWith('~') &&
    receipt &&
    (receipt.eventId === sourceEventId ||
      room.compareEventOrdering(sourceEventId, receipt.eventId) === -1)
  )
    return 'Read'
  for (const event of (channel ?? room).getLiveTimeline().getEvents()) {
    if (
      event.getType() !== MANAGEMENT_PROGRESS_EVENT ||
      event.getSender() !== partner ||
      !event.isEncrypted() ||
      event.isDecryptionFailure() ||
      event.isRedacted()
    )
      continue
    const parsed = managementProgressSchema.safeParse(event.getContent())
    if (!parsed.success || parsed.data.sourceEventId !== sourceEventId) continue
    const phase = parsed.data.phase
    if (phase === 'received' || phase === 'preparing') received = true
    if (phase === 'replying') responseStarted = true
    if (
      [
        'queued',
        'working',
        'searching',
        'reading',
        'tool',
        'approval',
        'input',
        'replying',
      ].includes(phase)
    )
      accepted = true
    if (phase === 'done') finished = true
  }
  // Admission and execution confirm delivery; later reconnects cannot undo that acknowledgement.
  const source = room
    .getLiveTimeline()
    .getEvents()
    .find((event) => event.getId() === sourceEventId && event.getSender() === owner)
  const command =
    typeof source?.getContent().body === 'string' &&
    (source.getContent().body.trimStart().startsWith('/') ||
      Boolean(source.getContent()['au.heard.approval']) ||
      Boolean(source.getContent()['au.heard.session']))
  return finished
    ? responseStarted
      ? 'Read'
      : command || accepted
        ? 'Sent'
        : 'Not confirmed'
    : accepted
      ? 'Sent'
      : received
        ? 'Queued'
        : 'Sending…'
}
