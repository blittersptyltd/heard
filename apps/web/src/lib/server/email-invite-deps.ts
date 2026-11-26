import 'server-only'
import { invitationEmail } from './invitation-email'
import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { operatorDeps } from '@/lib/server/operator-deps'
import { decryptSecret } from '@/lib/server/secrets'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { type EmailInviteDeps, type InviteRow } from '@/lib/server/invites'

export function emailInviteDeps(): EmailInviteDeps {
  const db = createAdminClient()
  return {
    async listMine(userId) {
      const { data, error } = await db
        .from('invites')
        .select('code, created_by, uses_left, expires_at, created_at')
        .eq('created_by', userId)
        .order('created_at', { ascending: false })
      if (error) throw new Error(`invites select: ${error.message}`)
      return (data ?? []) as InviteRow[]
    },
    async insert(row) {
      const { error } = await db.from('invites').insert(row)
      if (error) throw new Error(`invites insert: ${error.message}`)
    },
    async remove(userId, code) {
      const { data, error } = await db
        .from('invites')
        .update({ uses_left: 0 })
        .eq('created_by', userId)
        .eq('code', code)
        .select('code')
      if (error) throw new Error(`invites delete: ${error.message}`)
      return (data ?? []).length > 0
    },
    tokenFor: (userId, email, requestId) =>
      createHmac('sha256', serverEnv().APP_ENCRYPTION_KEY)
        .update(JSON.stringify(['email-invite', userId, email, requestId]))
        .digest('hex'),
    async sendEmail(email, token) {
      const config = await operatorDeps().provider('resend')
      const origin = serverEnv().ACCOUNT_SECURITY_APP_URL
      if (!config?.enabled || !origin) throw new Error('email_unavailable')
      const sender = config.sender.trim()
      if (
        !z.string().email().safeParse(sender).success ||
        !sender.toLowerCase().endsWith('@heardme.app')
      )
        throw new Error('email_unavailable')
      const app = new URL(origin)
      if (process.env.NODE_ENV === 'production' && app.origin !== 'https://heardme.app')
        throw new Error('email_unavailable')
      const link = new URL('/signup', app)
      link.searchParams.set('invite', token)
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${decryptSecret(config.encrypted_key).trim()}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `heard-invite-${token}`,
        },
        body: JSON.stringify({
          from: `Heard <${sender}>`,
          reply_to: 'support@heardme.app',
          to: [email],
          ...invitationEmail(link),
        }),
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new Error('email_unavailable')
      const body = await response.text()
      if (!body || !z.object({ id: z.string().min(1) }).safeParse(JSON.parse(body)).success)
        throw new Error('email_unavailable')
    },
    makeCode: () => `heard-${randomBytes(4).toString('hex')}`,
    now: () => new Date(),
  }
}
