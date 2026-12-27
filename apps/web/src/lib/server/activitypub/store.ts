import 'server-only'
import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { createAdminClient } from '../supabase-admin'
import { decryptSecret, encryptSecret } from '../secrets'
import { discoverActor, type ActorRoom } from './actors'
import { domain, username } from './protocol'

export interface Pilot {
  username?: string
  kind?: ActorRoom['kind']
  room_id: string
  enabled_at: string
  enabled: boolean
  discussion_moderator?: string | null
  signing_key: string | null
}
export interface Follow {
  local_actor?: string
  follow_id: string
  actor: string
  inbox: string
  state: 'pending' | 'accepted' | 'revoked'
  cursor_token: string
  followed_at: string
  due_at: string
}
export function federationEnabled() {
  return Boolean(
    process.env.HEARD_LOCAL_ONLY !== '1' &&
    process.env.NEXT_PUBLIC_SERVER_NAME &&
    (!process.env.VERCEL_ENV || process.env.VERCEL_ENV === 'production'),
  )
}
export async function pilot(name = username): Promise<Pilot | null> {
  if (!federationEnabled()) return null
  const { data, error } = await createAdminClient()
    .from('activitypub_pilot')
    .select('*')
    .eq('username', name)
    .maybeSingle()
  if (error) throw error
  return data
}
export async function registerActor(a: ActorRoom) {
  if (!federationEnabled()) return null
  const existing = await pilot(a.username)
  if (existing) return existing.enabled && existing.room_id === a.room_id ? existing : null
  return registerDiscoveredActor(a)
}

// The profile lookup already established absence. Never overwrite a
// concurrent registration and always check the winning row after insertion.
export async function registerDiscoveredActor(a: ActorRoom) {
  if (!federationEnabled()) return null
  await createAdminClient()
    .from('activitypub_pilot')
    .upsert(
      {
        username: a.username,
        room_id: a.room_id,
        kind: a.kind,
        enabled_at: '1970-01-01T00:00:00Z',
      },
      { onConflict: 'username', ignoreDuplicates: true },
    )
    .throwOnError()
  const p = await pilot(a.username)
  return p?.enabled && p.room_id === a.room_id ? p : null
}
export async function signingKey(p: Pilot) {
  if (p.signing_key) return decryptSecret(p.signing_key)
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const { error } = await createAdminClient()
    .from('activitypub_pilot')
    .update({ signing_key: encryptSecret(pem) })
    .eq('username', p.username ?? username)
    .is('signing_key', null)
  if (error) throw error
  const saved = await pilot(p.username)
  if (!saved?.signing_key) throw new Error('Missing pilot signing key')
  return decryptSecret(saved.signing_key)
}
export function publicKey(pem: string) {
  return createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString()
}

/** Resolve the room from authoritative public state before creating an actor or exposing counts. */
export async function actorForPost(room: string | null, author: string | null) {
  if (!federationEnabled()) return null
  if (!room && !author) return await pilot()
  if (!room || room.length > 255 || !author || author.length > 255) return null
  const db = createAdminClient()
  const { data: known } = await db
    .from('activitypub_pilot')
    .select('*')
    .eq('room_id', room)
    .maybeSingle()
    .throwOnError()
  if (known) return known as Pilot
  const { data: herd } = await db
    .from('group_directory')
    .select('fediverse_handle')
    .eq('room_id', room)
    .eq('listed', true)
    .maybeSingle()
    .throwOnError()
  const name =
    herd?.fediverse_handle ??
    (author.endsWith(':' + domain) && author.startsWith('@')
      ? author.slice(1, -domain.length - 1)
      : '')
  const found = await discoverActor(name)
  return found?.actor.room_id === room ? registerActor(found.actor) : null
}
