import 'server-only'
import { z } from 'zod'
import {
  type matrixGet,
  type PublicProfile,
  publicAuthorIdentity,
  publicDisplayName,
  requestPilotCheck,
} from '../public-profile'
import { discoverActor, isProfileName, profileVisible, type ActorRoom } from './actors'
import { loadTimeline, type Timeline } from './visitor-timeline'
import { domain } from './protocol'
import { publicPhoto, visibleRoom } from './source'

const base = { op: z.literal('read'), id: z.uuid(), username: z.string().refine(isProfileName) }
const room = z
  .string()
  .max(255)
  .regex(/^![^/\s?#]+$/)
const request = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.enum(['identity', 'actor']) }),
  z.strictObject({ ...base, kind: z.literal('visibility'), room }),
  z.strictObject({
    ...base,
    kind: z.literal('timeline'),
    previews: z.literal(true).optional(),
    after: z
      .string()
      .regex(/^\$[\w-]{1,255}$/)
      .optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('post'),
    room,
    event: z.string().regex(/^\$[\w-]{1,255}$/),
    since: z.number().nonnegative(),
  }),
])
type Input = z.infer<typeof request>
type Query = Input extends infer Q ? (Q extends Input ? Omit<Q, 'id' | 'op'> : never) : never
type Reader = typeof matrixGet
async function actorProfile(username: string, identityOnly: boolean, read?: Reader) {
  const found = await discoverActor(username, read, identityOnly)
  if (found && !identityOnly && found.actor.kind !== 'Group') {
    const p = found.profile
    p.displayName = await publicDisplayName(p.userId, p.displayName, (id) =>
      publicAuthorIdentity(id, read),
    )
  }
  return found
}

// This is the entire worker interface. No arbitrary Matrix path or client credentials.
export async function runPublicRead(
  raw: unknown,
  read: Reader,
  previews?: (profile: PublicProfile) => Promise<void>,
) {
  const q = request.parse(raw)
  if (q.kind === 'timeline') {
    const result = await timelinePage(q.username, q.after, read)
    if (result && !q.after && q.previews && previews) {
      await previews(result.profile).catch(() => console.warn('Profile previews unavailable'))
    }
    return { id: q.id, kind: q.kind, result }
  }
  const a: ActorRoom = {
    username: q.username,
    kind: q.username.startsWith('ai.') ? 'Service' : 'Person',
    room_id: 'room' in q ? q.room : '',
  }
  const result =
    q.kind === 'post'
      ? await publicPhoto(q.room, q.event, q.since, a, 'registeredProfile', read)
      : q.kind === 'visibility'
        ? await profileVisible(a, read)
        : await actorProfile(q.username, q.kind === 'identity', read)
  return { id: q.id, kind: q.kind, result }
}

const inFlight = new Map<string, Promise<unknown>>()
async function execute<T>(query: Query, local: () => Promise<T>): Promise<T> {
  if (
    domain === 'heardme.app' &&
    process.env.HEARD_FEDERATION_PILOT === 'braddown' &&
    process.env.HEARD_PUBLIC_READS !== '0'
  ) {
    const input = request.safeParse({ ...query, op: 'read', id: crypto.randomUUID() })
    if (input.success)
      try {
        const response = await requestPilotCheck(JSON.stringify(input.data), false)
        if (response?.ok) {
          const receipt = await response.json()
          if (receipt.id !== input.data.id || receipt.kind !== query.kind || !('result' in receipt))
            throw Error('Unmatched read')
          // Null and false are definitive denials. Only transport failures can fall back.
          return receipt.result
        }
        await response?.body?.cancel()
      } catch {
        console.warn('Public Matrix read unavailable', query.kind)
      }
  }
  return local()
}

function shared<T>(query: Query, local: () => Promise<T>): Promise<T> {
  const key = JSON.stringify(query)
  const pending = inFlight.get(key)
  if (pending) return pending as Promise<T>
  const task = execute(query, local).finally(() => inFlight.delete(key))
  inFlight.set(key, task)
  return task
}
async function timelinePage(username: string, after?: string, read?: Reader) {
  const result = await loadTimeline(username, after ? { after } : 'first', read)
  if (!result) return null
  const { more, ...profile } = result.profile
  // Only approved posts cross the worker boundary. The standalone path
  // retains its lazy loader to avoid a second trip to the same timeline.
  return { profile, hasMore: Boolean(more), ...(!read && more ? { more } : {}) }
}

export async function readTimeline(username: string): Promise<Timeline | null> {
  const page = (after?: string) =>
    shared(
      {
        kind: 'timeline',
        username,
        after,
        ...(!after && process.env.HEARD_PROFILE_PREVIEWS !== '0'
          ? { previews: true as const }
          : {}),
      },
      () => timelinePage(username, after),
    )
  const first = await page()
  if (!first) return null
  const { profile, hasMore, more } = first
  if (!hasMore || more) return { ...profile, more }
  const after = profile.posts.at(-1)?.eventId
  if (!after) return profile
  return {
    ...profile,
    more: async () => {
      const next = await page(after)
      if (!next || next.profile.roomId !== profile.roomId) throw Error('Profile changed')
      return next.profile.posts
    },
  }
}

export function readActor(username: string, identityOnly = false) {
  if (!isProfileName(username)) return discoverActor(username)
  return shared({ kind: identityOnly ? 'identity' : 'actor', username }, () =>
    actorProfile(username, identityOnly),
  )
}
export function readVisibility(room: string, a?: ActorRoom) {
  const local = () => visibleRoom(room, a)
  return a && a.kind !== 'Group' && a.room_id === room
    ? shared({ kind: 'visibility', room, username: a.username }, local)
    : local()
}
export function readPost(
  room: string,
  event: string,
  since: number,
  a?: ActorRoom,
  requireAlias = false,
) {
  const local = () =>
    publicPhoto(room, event, since, a, requireAlias ? 'registeredProfile' : 'discussion')
  if (!a || a.kind === 'Group' || a.room_id !== room) return local()
  const query = { kind: 'post' as const, username: a.username, room, event, since }
  return requireAlias ? execute(query, local) : shared(query, local)
}
