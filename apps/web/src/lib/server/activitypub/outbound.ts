import 'server-only'
import { profileHint, rememberProfile, speculate } from './profile-hints'
import { resolveProfileRoom } from './actors'
import { z } from 'zod'
import { type matrixGet } from '../public-profile'
import { localMember } from './group-post'
import { actorUrl, discoverActor, isProfileName, profileVisible, type ActorRoom } from './actors'
import { digestId } from './protocol'
import { publicPhoto } from './source'
import { FederationHttpError, sendSigned } from './transport'

const room = z
  .string()
  .regex(/^![^/\s?#]+$/)
  .max(255)
const event = z.string().regex(/^\$[\w-]{1,255}$/)
const actor = z.strictObject({
  username: z.string().refine(isProfileName),
  room_id: room,
  kind: z.enum(['Person', 'Service']),
})
const publication = z.strictObject({
  event,
  since: z.number().nonnegative(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
})
const start = z.strictObject({
  op: z.literal('outbound'),
  step: z.literal('start'),
  id: z.uuid(),
  hint: z.string().refine(isProfileName).optional(),
  post: z.strictObject({ room, event }).optional(),
})
const summary = z.object({
  actor: z.string(),
  type: z.enum(['Create', 'Update', 'Like', 'Announce', 'Undo']),
})
const verify = z.strictObject({
  op: z.literal('outbound'),
  step: z.literal('verify'),
  id: z.uuid(),
  actor,
  publication: publication.optional(),
  activity: summary,
})
const deliver = verify.extend({
  step: z.literal('deliver'),
  inbox: z.string().max(2048),
  headers: z.strictObject({
    host: z.string(),
    date: z.string(),
    accept: z.string(),
    signature: z.string(),
    'content-type': z.string(),
    digest: z.string(),
  }),
  // Preserve the signed JSON field order across parsing and the gateway.
  activity: z.custom<{ actor: string; type: string }>((value) => summary.safeParse(value).success),
})
export const outboundCommand = z.discriminatedUnion('step', [start, verify, deliver])
export type VerifiedPost = NonNullable<Awaited<ReturnType<typeof publicPhoto>>>
export type StartResult = {
  user: string | null
  actor: ActorRoom | null
  post: VerifiedPost | null
}
type Dependencies = {
  identify: () => Promise<string | null>
  session: () => Promise<typeof matrixGet>
  send?: typeof sendSigned
}

// Two phases around the durable store. The worker resolves the sender from
// whoami, never from a client-provided identity. Only room reads use the
// public service session. A worker restart between phases needs no cache.
export async function beginOutbound(
  q: z.infer<typeof start>,
  deps: Dependencies,
): Promise<StartResult> {
  const identity = deps.identify()
  const candidate = q.hint && profileHint(q.hint)
  // Only a recently verified public room may be read ahead. Untrusted
  // hints can never select the sender. Matrix still authenticates every call.
  const early =
    candidate && (!q.post || q.post.room === candidate.room_id)
      ? speculate(
          deps.session().then(async (read) => {
            if (q.post)
              return publicPhoto(
                candidate.room_id,
                q.post.event,
                0,
                candidate,
                'registeredProfile',
                read,
              )
            const [alias, visible] = await Promise.all([
              resolveProfileRoom(candidate.username, read),
              profileVisible(candidate, read),
            ])
            return { eligible: visible, alias }
          }),
        )
      : undefined
  const user = await identity
  const name = user && localMember(user)
  if (!name || !isProfileName(name)) return { user: null, actor: null, post: null }
  if (candidate && name === candidate.username && early) {
    const result = await early
    if ('error' in result) throw result.error
    const value = result.value
    if (value && 'eligible' in value) {
      if (!value.alias) return { user, actor: null, post: null }
      if (value.alias.room_id === candidate.room_id && value.alias.kind === candidate.kind)
        return { user, actor: value.eligible ? candidate : null, post: null }
      // Alias changed. Resolve and check the new room from scratch.
    } else return { user, actor: value ? candidate : null, post: value }
  }
  const read = await deps.session()
  if (!q.post) {
    const found = await discoverActor(name, read, true)
    if (found) rememberProfile(found.actor)
    return { user, actor: found?.actor ?? null, post: null }
  }
  const a: ActorRoom = {
    username: name,
    room_id: q.post.room,
    kind: name.startsWith('ai.') ? 'Service' : 'Person',
  }
  const post = await publicPhoto(a.room_id, q.post.event, 0, a, 'registeredProfile', read)
  if (post) rememberProfile(a)
  return { user, actor: post ? a : null, post }
}
export function postRevision(post: VerifiedPost) {
  return digestId(JSON.stringify(post))
}

export async function runOutbound(input: unknown, deps: Dependencies) {
  const q = outboundCommand.parse(input)
  const start = performance.now()
  if (q.step === 'start') {
    const result = await beginOutbound(q, deps)
    return { id: q.id, result, ms: Math.round(performance.now() - start) }
  }
  const a = q.actor
  if (
    q.activity.actor !== actorUrl(a.username) ||
    (a.kind === 'Service') !== a.username.startsWith('ai.')
  )
    throw Error('Wrong actor')
  const validated = async () => {
    if (q.activity.type === 'Undo') return !q.publication
    const read = await deps.session()
    if (!q.publication) return profileVisible(a, read)
    const p = q.publication
    const fresh = await publicPhoto(a.room_id, p.event, p.since, a, 'registeredProfile', read)
    return !!fresh && postRevision(fresh) === p.revision
  }
  if (!(await validated())) return { id: q.id, result: 'denied' as const }
  const checked = Math.round(performance.now() - start)
  // A direct peer check cannot deliver. Only the web process has the
  // destination and signed payload for this job.
  if (q.step === 'verify') return { id: q.id, result: 'verified' as const, ms: checked }
  let result: 'accepted' | 'gone' | 'deferred' = 'accepted'
  try {
    await (deps.send ?? sendSigned)(q.inbox, q.activity, new Headers(q.headers))
  } catch (e) {
    result = e instanceof FederationHttpError && [404, 410].includes(e.status) ? 'gone' : 'deferred'
  }
  return { id: q.id, result, checked, ms: Math.round(performance.now() - start) }
}
