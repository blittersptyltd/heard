import {
  profileHint,
  rememberProfile,
  speculate,
} from '../../src/lib/server/activitypub/profile-hints'
import { z } from 'zod'
import { actorPage, actorUrl, isProfileName } from '../../src/lib/server/activitypub/actors'
import { discoveryId, objectId, context } from '../../src/lib/server/activitypub/protocol'
import { federatedNote } from '../../src/lib/server/activitypub/quotes'
import { publicPhoto } from '../../src/lib/server/activitypub/source'

const query = z.strictObject({
  username: z.string().refine(isProfileName),
  eventId: z.string().regex(/^\$[\w-]{1,255}$/),
  literal: z.boolean(),
})
const row = z.strictObject({
  username: z.string(),
  kind: z.enum(['Person', 'Service']),
  room_id: z.string().startsWith('!'),
  enabled: z.literal(true),
})
type Reader = (path: string) => Promise<Response>
type Callback = (message: object) => Promise<Response>
const pending = new Map<string, Promise<object | null>>()

// Share only simultaneous reads of the same spelling. Never retain content,
// room bindings, disabled flags or negative results after completion.
export async function publicLookup(
  input: unknown,
  callback: Callback,
  reader: () => Promise<Reader>,
) {
  const parsed = query.safeParse(input)
  if (!parsed.success) return null
  const q = parsed.data
  const actor = actorUrl(q.username)
  const id = (q.literal ? discoveryId : objectId)(q.eventId, actor)
  const existing = pending.get(id)
  if (existing) return existing
  const task = lookup(q, actor, id, callback, reader).finally(() => pending.delete(id))
  pending.set(id, task)
  return task
}

async function lookup(
  q: z.infer<typeof query>,
  actor: string,
  id: string,
  callback: Callback,
  reader: () => Promise<Reader>,
) {
  const start = performance.now()
  async function resolve(web: boolean) {
    const response = await callback({ op: 'post', ...q, web })
    if (response.status === 404) return null
    if (!response.ok) throw Error('Registration unavailable')
    const body = await response.json()
    if (response.headers.get('content-type')?.split(';')[0] === 'application/activity+json') {
      if (
        body?.type !== 'Note' ||
        body.id !== id ||
        body.attributedTo !== actor ||
        !Array.isArray(body.to) ||
        !body.to.includes(context + '#Public')
      )
        throw Error('Unexpected public object')
      return { note: body }
    }
    if (web) throw Error('Expected web Note')
    const a = row.parse(body.registration)
    if (a.username !== q.username) throw Error('Unexpected profile')
    return { profile: a }
  }
  // During session recovery let the authenticated web handler do the
  // entire read. Decide before asking for registration to avoid replay.
  const read = await reader().catch(() => null)
  if (!read) return (await resolve(true))?.note ?? null
  // Overlap the web registration round trip with fresh Matrix checks.
  // A stale pointer never substitutes for the live registration.
  const hint = profileHint(q.username)
  const early =
    hint && speculate(publicPhoto(hint.room_id, q.eventId, 0, hint, 'registeredProfile', read))
  const result = await resolve(false)
  if (!result || !result.profile) return result?.note ?? null
  const registered = performance.now()
  const a = result.profile
  const checked =
    early && hint?.room_id === a.room_id && hint.kind === a.kind ? await early : undefined
  if (checked && 'error' in checked) throw checked.error
  const post = checked
    ? checked.value
    : await publicPhoto(a.room_id, q.eventId, 0, a, 'registeredProfile', read)
  if (!post) return null
  rememberProfile(a)
  if (post.quote) return (await resolve(true))?.note ?? null
  const note = {
    '@context': context,
    ...(await federatedNote(post, actor, actorPage(a), actor, id)),
  }
  const end = performance.now()
  console.info('Public post lookup', {
    registrationMs: Math.round(registered - start),
    matrixAndRenderMs: Math.round(end - registered),
    totalMs: Math.round(end - start),
  })
  return note
}
