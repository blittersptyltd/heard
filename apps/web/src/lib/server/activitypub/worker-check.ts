import 'server-only'
import { z } from 'zod'
import { authenticate, exchange, InvalidActivity } from './transport'
import { publicPhoto } from './source'
import { interaction } from './interactions'
import { origin } from './protocol'

const payload = z.object({
  id: z.uuid(),
  actorId: z.string().max(2048),
  room: z.string().startsWith('!').max(255),
  event: z.string().startsWith('$').max(512).nullable(),
  headers: z.record(z.string(), z.string()),
  lookup: z.object({
    host: z.string(),
    accept: z.string(),
    date: z.string(),
    signature: z.string(),
  }),
  body: z.base64().max(87384),
})

// Every submitted body is verified here, even on a cache hit. Re-derive the
// actor and event so a receipt cannot authorize a different visibility read.
export async function workerCheck(
  input: unknown,
  read: (path: string) => Promise<Response>,
  fetchActor = exchange,
) {
  const p = payload.parse(input)
  const bytes = Buffer.from(p.body, 'base64')
  if (bytes.length > 65536) throw new InvalidActivity('Oversized delivery')
  const local = origin + '/ap/braddown'
  const request = new Request(local + '/inbox', { method: 'POST', headers: p.headers })
  const change = interaction(JSON.parse(bytes.toString()), local)
  if (!change || change.p_actor !== p.actorId || change.p_event !== p.event)
    throw new InvalidActivity('Mismatched activity')
  const start = performance.now()
  await authenticate(
    request,
    bytes,
    p.actorId,
    '',
    (id) => fetchActor(id, null, undefined, local, new Headers(p.lookup)),
    local,
    true,
  )
  const verified = performance.now()
  const visible =
    !p.event ||
    Boolean(
      await publicPhoto(
        p.room,
        p.event,
        0,
        { room_id: p.room, username: 'braddown', kind: 'Person' },
        'signed',
        read,
      ),
    )
  return {
    id: p.id,
    visible,
    verifyMs: Math.round(verified - start),
    matrixMs: Math.round(performance.now() - verified),
  }
}
