import 'server-only'
import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { createAdminClient } from '../supabase-admin'
import { decryptSecret, encryptSecret } from '../secrets'
import { domain, username } from './protocol'

export interface Pilot {
  room_id: string
  enabled_at: string
  enabled: boolean
  discussion_moderator?: string | null
  signing_key: string | null
}
export interface Follow {
  follow_id: string
  actor: string
  inbox: string
  state: 'pending' | 'accepted' | 'revoked'
  cursor_token: string
  followed_at: string
  due_at: string
}
export async function pilot(): Promise<Pilot | null> {
  if (
    process.env.NEXT_PUBLIC_SERVER_NAME !== domain ||
    (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production')
  )
    return null
  const { data, error } = await createAdminClient()
    .from('activitypub_pilot')
    .select('*')
    .eq('username', username)
    .maybeSingle()
  if (error) throw error
  return data
}
export async function signingKey(p: Pilot) {
  if (p.signing_key) return decryptSecret(p.signing_key)
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const { error } = await createAdminClient()
    .from('activitypub_pilot')
    .update({ signing_key: encryptSecret(pem) })
    .eq('username', username)
    .is('signing_key', null)
  if (error) throw error
  const saved = await pilot()
  if (!saved?.signing_key) throw new Error('Missing pilot signing key')
  return decryptSecret(saved.signing_key)
}
export function publicKey(pem: string) {
  return createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString()
}
