import { createHash } from 'node:crypto'
import type { Pilot } from './store'
import { origin, domain, context } from './protocol'
import { createAdminClient } from '../supabase-admin'
import { publicProfileDetails, matrixGet, type PublicProfile } from '../public-profile'
import { isPublicHerd } from '../herd-feed'

export interface ActorRoom {
  username: string
  room_id: string
  kind: 'Person' | 'Service' | 'Group'
}
export const herdHandle = (room: string) => 'herd.' + createHash('md5').update(room).digest('hex')
export const actorUrl = (name: string) => origin + '/ap/' + encodeURIComponent(name)
export const actorPage = (a: ActorRoom) =>
  origin +
  (a.kind === 'Group'
    ? '/g/' + encodeURIComponent(a.room_id)
    : '/u/' + encodeURIComponent(a.username))
export function webfinger(name: string, page: string) {
  const url = actorUrl(name)
  return {
    subject: 'acct:' + name + '@' + domain,
    aliases: [url, page],
    links: [
      { rel: 'self', type: 'application/activity+json', href: url },
      { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: page },
    ],
  }
}
export async function publicGroup(roomId: string) {
  const { data } = await createAdminClient()
    .from('group_directory')
    .select('room_id,name,description,image_mxc')
    .eq('room_id', roomId)
    .eq('listed', true)
    .maybeSingle()
    .throwOnError()
  if (
    !data ||
    !(await isPublicHerd(
      {
        get: async (path) => {
          const response = await matrixGet(path)
          if (!response.ok && response.status !== 403 && response.status !== 404)
            throw Error('Public Herd state unavailable')
          return response
        },
        listedHerds: async () => [],
        now: Date.now,
      },
      roomId,
    ))
  )
    return null
  return data
}
type State = { type: string; state_key: string; sender: string; content: Record<string, unknown> }[]
// A page of cards often checks the same room concurrently. Share only in-flight reads
// so a later request observes privacy changes immediately.
const pending = new Map<string, ReturnType<typeof readMatrix>>()
async function read(path: string) {
  const inFlight = pending.get(path)
  if (inFlight) return inFlight
  const request = readMatrix(path).finally(() => pending.delete(path))
  pending.set(path, request)
  return request
}
async function readMatrix(path: string) {
  const response = await matrixGet(path)
  if (response.status === 403 || response.status === 404) return null
  if (!response.ok) throw Error('Matrix public state unavailable')
  return response.json()
}
export function everyoneState(state: State, owner: string) {
  const get = (type: string) => state.find((e) => e.type === type && e.state_key === '')
  const group = get('au.heard.group')
  return (
    group?.sender === owner &&
    group.content.kind === 'profile' &&
    group.content.audience === 'everyone' &&
    get('m.room.history_visibility')?.content.history_visibility === 'world_readable' &&
    get('m.room.join_rules')?.content.join_rule === 'public' &&
    !get('m.room.encryption')
  )
}
export async function profileVisible(a: ActorRoom) {
  const state: State | null = await read(
    '/_matrix/client/v3/rooms/' + encodeURIComponent(a.room_id) + '/state',
  )
  return !!state && everyoneState(state, '@' + a.username + ':' + domain)
}
export async function discoverActor(
  username: string,
): Promise<{ actor: ActorRoom; profile: PublicProfile } | null> {
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(username)) return null
  if (/^herd\.[0-9a-f]{32}$/.test(username)) {
    const { data } = await createAdminClient()
      .from('group_directory')
      .select('room_id')
      .eq('fediverse_handle', username)
      .eq('listed', true)
      .maybeSingle()
      .throwOnError()
    if (!data) return null
    const herd = await publicGroup(data.room_id)
    if (!herd) return null
    return {
      actor: { username, room_id: herd.room_id, kind: 'Group' },
      profile: {
        userId: username,
        displayName: herd.name,
        avatarUrl: herd.image_mxc,
        roomId: herd.room_id,
        posts: [],
        details: { version: 1, bio: herd.description, intro: null },
      },
    }
  }
  const resolved = await read(
    '/_matrix/client/v3/directory/room/' + encodeURIComponent('#p.' + username + ':' + domain),
  )
  if (!resolved?.room_id) return null
  const actor: ActorRoom = {
    username,
    room_id: resolved.room_id,
    kind: username.startsWith('ai.') ? 'Service' : 'Person',
  }
  const base = '/_matrix/client/v3/rooms/' + encodeURIComponent(actor.room_id)
  const state: State | null = await read(base + '/state')
  const userId = '@' + username + ':' + domain
  if (!state || !everyoneState(state, userId)) return null
  const get = (type: string) => state.find((e) => e.type === type && e.state_key === '')?.content
  const pointer = get('au.heard.profile_details_pointer')?.event_id
  const details =
    typeof pointer === 'string' && pointer.startsWith('$')
      ? publicProfileDetails(await read(base + '/event/' + encodeURIComponent(pointer)), userId)
      : undefined
  const name = get('m.room.name')?.name,
    avatar = get('m.room.avatar')?.url
  return {
    actor,
    profile: {
      userId,
      roomId: actor.room_id,
      displayName: typeof name === 'string' ? name : username,
      avatarUrl: typeof avatar === 'string' ? avatar : null,
      posts: [],
      details,
    },
  }
}
export function actorDocument(a: ActorRoom, profile: PublicProfile, pem: string) {
  const id = actorUrl(a.username)
  return {
    '@context': [context, 'https://w3id.org/security/v1'],
    id,
    type: a.kind,
    preferredUsername: a.username,
    name: profile.displayName,
    summary: (profile.details?.bio ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;'),
    url: actorPage(a),
    inbox: id + '/inbox',
    outbox: id + '/outbox',
    followers: id + '/followers',
    ...(profile.avatarUrl && {
      icon: {
        type: 'Image',
        url: origin + '/api/public-media?mxc=' + encodeURIComponent(profile.avatarUrl),
      },
    }),
    publicKey: { id: id + '#main-key', owner: id, publicKeyPem: pem },
  }
}

export function scopeOf(p: Pilot): ActorRoom | undefined {
  return p.username && p.kind
    ? { username: p.username, kind: p.kind, room_id: p.room_id }
    : undefined
}
