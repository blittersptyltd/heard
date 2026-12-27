import 'server-only'
import { interaction } from './interactions'
import { origin, postEventFromUrl } from './protocol'
import { authenticate, InvalidActivity, type exchange } from './transport'
import { publicPhoto } from './source'

export const pilotActor = origin + '/ap/braddown'
export const pilotInbox = pilotActor + '/inbox'

// Leave follows, remote timeline deliveries, ambiguous Undo and Herd
// interactions to the regular inbox. Never short-circuit subscription handling.
export function directChange(value: unknown) {
  if (!value || typeof value !== 'object' || !('type' in value)) return
  if (value.type === 'Undo') {
    const original = (value as { object?: { type?: string; object?: string | { id?: string } } })
      .object
    if (original?.type !== 'Like' && original?.type !== 'Announce') return
    const target = typeof original.object === 'string' ? original.object : original.object?.id
    if (typeof target !== 'string' || !postEventFromUrl(target, pilotActor)) return
  } else if (!['Like', 'Announce', 'Create', 'Update'].includes(String(value.type))) return
  try {
    const change = interaction(value, pilotActor)
    return change || undefined
  } catch {
    throw new InvalidActivity('Invalid interaction')
  }
}

export async function processDirect(
  req: Request,
  bytes: Buffer,
  deps: {
    lookup: typeof exchange
    session: () => Promise<{ room: string; read: (path: string) => Promise<Response> }>
    forward: (room?: string) => Promise<number>
  },
) {
  const receivedAt = Date.now()
  const activity = JSON.parse(bytes.toString())
  const change = directChange(activity)
  if (!change) return deps.forward()
  const start = performance.now()
  await authenticate(req, bytes, change.p_actor, '', deps.lookup, pilotActor, true)
  const verified = performance.now()
  const { room, read } = await deps.session()
  if (
    change.p_event &&
    !(await publicPhoto(
      room,
      change.p_event,
      0,
      { room_id: room, username: 'braddown', kind: 'Person' },
      'signed',
      read,
    ))
  )
    return 202
  const checked = performance.now()
  const status = await deps.forward(room)
  // The authenticated HTTP Date describes this attempt, with second precision.
  // Never compare an Undo or edit to the original post's publication time.
  const signedAt = Date.parse(req.headers.get('date') ?? '')
  const published =
    activity.type === 'Create'
      ? (activity.published ?? activity.object?.published)
      : activity.type === 'Announce'
        ? activity.published
        : undefined
  const publishedAt =
    typeof published === 'string' && published.length <= 40 ? Date.parse(published) : NaN
  console.info(
    'Railway inbox',
    JSON.stringify({
      kind: change.p_kind,
      undo: change.p_withdrawn,
      status,
      signedDateAgeMs: receivedAt - signedAt,
      publishedToDateMs: Number.isFinite(publishedAt) ? signedAt - publishedAt : undefined,
      verifyMs: Math.round(verified - start),
      matrixMs: Math.round(checked - verified),
      commitMs: Math.round(performance.now() - checked),
    }),
  )
  return status
}
