import 'server-only'
import { createAdminClient } from './supabase-admin'
import { encryptSecret } from './secrets'

type Identity = { creator: string; fingerprint: string }
export async function hermesImageIdentity(persona: string): Promise<Identity | null> {
  if (!persona.startsWith('@ai.')) return null
  const { data, error } = await createAdminClient()
    .rpc('hermes_image_identity', { p_persona: persona })
    .maybeSingle<Identity>()
  if (error) throw Error('identity_unavailable')
  return data
}
const grants = () => createAdminClient().from('hermes_image_grants')
export async function imageSelection(persona: string, creator: string) {
  const { data, error } = await grants()
    .select('room_ids,revision,fingerprint')
    .eq('persona', persona)
    .eq('creator', creator)
    .maybeSingle<{ room_ids: string[]; revision: string; fingerprint: string }>()
  if (error) throw Error('grants_unavailable')
  return data
}

export async function saveImageSelection(
  persona: string,
  creator: string,
  revision: string | null,
  rooms: string[],
  fingerprint: string | null,
  token: string,
) {
  if (!rooms.length && !revision) return true
  if (!rooms.length) {
    const { data, error } = await grants()
      .delete()
      .eq('creator', creator)
      .eq('persona', persona)
      .eq('revision', revision)
      .select('revision')
      .maybeSingle()
    if (error) throw Error('delete_failed')
    return !!data
  }
  if (!fingerprint) return false
  const next = {
    persona,
    creator,
    room_ids: rooms,
    owner_ciphertext: encryptSecret(token),
    fingerprint,
    revision: crypto.randomUUID(),
  }
  const q = revision
    ? grants().update(next).eq('creator', creator).eq('persona', persona).eq('revision', revision)
    : grants().insert(next)
  const { data, error } = await q.select('revision').maybeSingle()
  if (error && error.code !== '23505') throw Error('save_failed')
  return !!data
}

// Deliberately outside the managed-agent lookup. This never supplies credentials
// to posting, profile editing, login, rotation or assistant administration.
export async function hermesArtwork(persona: string) {
  const identity = await hermesImageIdentity(persona)
  if (!identity) return null
  const { data, error } = await grants()
    .select('room_ids,owner_ciphertext,revision')
    .eq('persona', persona)
    .eq('creator', identity.creator)
    .eq('fingerprint', identity.fingerprint)
    .maybeSingle<{ room_ids: string[]; owner_ciphertext: string; revision: string }>()
  if (error) throw Error('grant_unavailable')
  return {
    personaRevision: data?.revision ?? null,
    matrix_user_id: persona,
    owner_user_id: identity.creator,
    herd_image_ids: data?.room_ids ?? [],
    owner_publish_token_ciphertext: data?.owner_ciphertext ?? null,
    can_post_in_any_herd: false,
    owner_herd_ids: [] as string[],
    can_post_as_owner: false,
    can_update_owner_profile: false,
  }
}
