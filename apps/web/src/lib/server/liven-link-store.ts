import 'server-only'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'

export const linkIntentSchema = z.object({
  id: z.uuid(),
  actor_user_id: z.string(),
  target_id: z.uuid(),
  expected_version: z.uuid(),
  state_hash: z.string(),
  browser_hash: z.string(),
  secret_ciphertext: z.string().nullable(),
  status: z.enum(['pending', 'exchanging', 'candidate', 'refreshing', 'cancelled', 'failed']),
  expires_at: z.string(),
})
export type LinkIntent = z.infer<typeof linkIntentSchema>
export function livenLinkStore() {
  const db = createAdminClient()
  return {
    async active(actor: string, userId: string) {
      const { data, error } = await db
        .from('liven_profile_targets')
        .select('active_intent_id')
        .eq('matrix_user_id', userId)
        .maybeSingle()
      if (error) throw new Error('Unable to read linked profile')
      if (!data?.active_intent_id) return null
      const { data: intent, error: intentError } = await db
        .from('liven_profile_intents')
        .select('*')
        .eq('id', data.active_intent_id)
        .eq('actor_user_id', actor)
        .maybeSingle()
      if (intentError) throw new Error('Unable to read linked profile')
      return intent ? linkIntentSchema.parse(intent) : null
    },
    async setupForTarget(actor: string, userId: string, status: 'pending' | 'candidate') {
      const target = await this.target(userId)
      let query = db
        .from('liven_profile_intents')
        .select('*')
        .eq('actor_user_id', actor)
        .eq('target_id', target.id)
        .eq('status', status)
        .gt('expires_at', new Date().toISOString())
      if (status === 'candidate' && target.active_intent_id)
        query = query.neq('id', target.active_intent_id)
      const { data, error } = await query
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw new Error('Unable to read setup')
      return data ? linkIntentSchema.parse(data) : null
    },
    async operation(actor: string, operationId: string) {
      const { data, error } = await db
        .from('liven_profile_operations')
        .select('status,request_hash,intent_id')
        .eq('id', operationId)
        .eq('actor_user_id', actor)
        .maybeSingle()
      if (error) throw new Error('Unable to read profile operation')
      return data
        ? z
            .object({
              status: z.enum(['applying', 'partial', 'complete']),
              request_hash: z.string(),
              intent_id: z.uuid(),
            })
            .parse(data)
        : null
    },

    async owned(actor: string, intentId: string) {
      const { data, error } = await db
        .from('liven_profile_intents')
        .select('*')
        .eq('id', intentId)
        .eq('actor_user_id', actor)
        .maybeSingle()
      if (error) throw new Error('Unable to load profile link')
      return data ? linkIntentSchema.parse(data) : null
    },
    async cancel(actor: string, intentId: string) {
      const { error } = await db.rpc('cancel_liven_profile_intent', {
        p_id: intentId,
        p_actor: actor,
      })
      if (error) throw new Error('A profile update is pending; reconcile it before unlinking')
    },
    async clearSecret(actor: string, intentId: string) {
      const { error } = await db
        .from('liven_profile_intents')
        .update({ secret_ciphertext: null })
        .eq('id', intentId)
        .eq('actor_user_id', actor)
        .eq('status', 'cancelled')
      if (error) throw new Error('Unable to clear disconnected profile')
    },

    async claimOperation(
      actor: string,
      intentId: string,
      operationId: string,
      requestHash: string,
    ) {
      const { data, error } = await db.rpc('claim_liven_profile_operation', {
        p_id: operationId,
        p_actor: actor,
        p_intent: intentId,
        p_hash: requestHash,
      })
      if (error) throw new Error('Another profile update is pending or this profile changed')
      return z
        .object({ status: z.enum(['applying', 'complete', 'partial']), attemptId: z.uuid() })
        .parse(data)
    },
    async finishOperation(actor: string, operationId: string, success: boolean, attemptId: string) {
      const { error } = await db.rpc('finish_liven_profile_operation', {
        p_id: operationId,
        p_actor: actor,
        p_success: success,
        p_attempt: attemptId,
      })
      if (error) throw new Error('Could not record profile update')
    },

    async target(userId: string) {
      const { error: insertError } = await db
        .from('liven_profile_targets')
        .upsert(
          { matrix_user_id: userId },
          { onConflict: 'matrix_user_id', ignoreDuplicates: true },
        )
      if (insertError) throw new Error('Unable to prepare profile link')
      const { data, error } = await db
        .from('liven_profile_targets')
        .select('id,version,matrix_user_id,active_intent_id')
        .eq('matrix_user_id', userId)
        .single()
      if (error) throw new Error('Unable to read profile link')
      return z
        .object({
          id: z.uuid(),
          version: z.uuid(),
          matrix_user_id: z.string(),
          active_intent_id: z.uuid().nullable().optional(),
        })
        .parse(data)
    },
    async candidate(actor: string, intentId: string) {
      const { data, error } = await db
        .from('liven_profile_intents')
        .select('*')
        .eq('id', intentId)
        .eq('actor_user_id', actor)
        .eq('status', 'candidate')
        .gt('expires_at', new Date().toISOString())
        .maybeSingle()
      if (error) throw new Error('Unable to read pending profile')
      return data ? linkIntentSchema.parse(data) : null
    },
    async insert(intent: LinkIntent) {
      const { error } = await db
        .from('liven_profile_intents')
        .insert(linkIntentSchema.parse(intent))
      if (error) throw new Error('Unable to save profile link')
    },
    async find(stateHash: string) {
      const { data, error } = await db
        .from('liven_profile_intents')
        .select('*')
        .eq('state_hash', stateHash)
        .maybeSingle()
      if (error) throw new Error('Unable to read profile link')
      return data ? linkIntentSchema.parse(data) : null
    },
    async transition(
      id: string,
      from: LinkIntent['status'],
      status: LinkIntent['status'],
      secret: string | null,
      expiresAt?: string,
    ) {
      const { data, error } = await db
        .from('liven_profile_intents')
        .update({
          status,
          secret_ciphertext: secret,
          ...(expiresAt ? { expires_at: expiresAt } : {}),
        })
        .eq('id', id)
        .eq('status', from)
        .gt('expires_at', new Date().toISOString())
        .select('id')
        .maybeSingle()
      if (error) throw new Error('Unable to update profile link')
      return !!data
    },
  }
}
