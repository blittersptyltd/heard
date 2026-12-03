import 'server-only'
import { createAdminClient } from './supabase-admin'

export interface SecurityAccount {
  user_id: string
  version: number
  email: string | null
  phone: string | null
  totp_secret: string | null
  totp_last_step: number
  email_enabled: boolean
  sms_enabled: boolean
  backup_hashes: string[]
}
export interface SecurityChallenge {
  id: string
  user_id: string
  version: number
  purpose: string
  code_hash: string
  payload: string | null
  expires_at: string
  used_at: string | null
  attempts: number
}
export interface SecurityStore {
  account(userId: string, create?: boolean): Promise<SecurityAccount | null>
  userForEmail(email: string): Promise<string | null>
  challenge(id: string): Promise<SecurityChallenge | null>
  createChallenge(challenge: Omit<SecurityChallenge, 'used_at' | 'attempts'>): Promise<void>
  invalidate(id: string): Promise<void>
  rate(bucket: string, limit: number, seconds: number): Promise<boolean>
  authorize(
    account: SecurityAccount,
    proof: Record<string, unknown>,
    requireMfa: boolean,
    challenge: SecurityChallenge | null,
    hash: string | null,
    change?: Record<string, unknown>,
  ): Promise<boolean>
}
export function securityStore(): SecurityStore {
  const db = createAdminClient()
  return {
    async userForEmail(email) {
      // This column is populated only after email proof has been verified.
      const { data, error } = await db
        .from('account_security')
        .select('user_id')
        .eq('email', email)
        .maybeSingle()
      if (error) throw new Error('security_store_unavailable')
      return data?.user_id ?? null
    },
    async account(userId, create = false) {
      if (create) {
        const { error } = await db
          .from('account_security')
          .upsert({ user_id: userId }, { onConflict: 'user_id', ignoreDuplicates: true })
        if (error) throw new Error('security_store_unavailable')
      }
      const { data, error } = await db
        .from('account_security')
        .select('*')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw new Error('security_store_unavailable')
      return data as SecurityAccount | null
    },
    async challenge(id) {
      const { data, error } = await db
        .from('security_challenges')
        .select('*')
        .eq('id', id)
        .maybeSingle()
      if (error) throw new Error('security_store_unavailable')
      return data as SecurityChallenge | null
    },
    async createChallenge(challenge) {
      const { error } = await db.from('security_challenges').insert(challenge)
      if (error) throw new Error('security_store_unavailable')
    },
    async invalidate(id) {
      const { error } = await db
        .from('security_challenges')
        .update({ used_at: new Date().toISOString() })
        .eq('id', id)
      if (error) throw new Error('security_store_unavailable')
    },
    async rate(bucket, limit, seconds) {
      const { data, error } = await db.rpc('security_rate_limit', {
        p_bucket: bucket,
        p_limit: limit,
        p_seconds: seconds,
      })
      if (error) throw new Error('security_store_unavailable')
      return data === true
    },
    async authorize(account, proof, requireMfa, challenge, hash, change = {}) {
      const { data, error } = await db.rpc('security_authorize', {
        p_user: account.user_id,
        p_version: account.version,
        p_proof: proof,
        p_require_mfa: requireMfa,
        p_challenge: challenge?.id ?? null,
        p_hash: hash,
        p_change: change,
      })
      if (error) throw new Error('security_store_unavailable')
      return data === true
    },
  }
}
