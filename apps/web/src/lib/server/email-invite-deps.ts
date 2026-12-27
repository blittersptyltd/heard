import 'server-only'
import { deliver } from './delivery'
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
      const config = await operatorDeps().provider('email')
      const origin = serverEnv().ACCOUNT_SECURITY_APP_URL
      if (!config?.enabled || !origin) throw new Error('email_unavailable')
      const sender = config.sender.trim()
      const app = new URL(origin)
      // Always use the configured origin. Keep the hosted service's sender policy.
      if (
        !z.string().email().safeParse(sender).success ||
        app.username ||
        app.password ||
        (app.hostname === 'heardme.app' && !sender.toLowerCase().endsWith('@heardme.app')) ||
        (app.protocol !== 'https:' &&
          !(app.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(app.hostname)))
      )
        throw new Error('email_unavailable')
      const replyTo = app.hostname === 'heardme.app' ? 'support@heardme.app' : sender
      const link = new URL('/signup', app)
      link.searchParams.set('invite', token)
      const result = await deliver(
        config.provider,
        sender,
        decryptSecret(config.encrypted_key).trim(),
        {
          id: 'heard-invite-' + token,
          fromName: 'Heard',
          replyTo,
          to: email,
          ...invitationEmail(link, replyTo),
        },
      )
      if (result.status !== 'accepted') throw new Error('email_unavailable')
    },
    makeCode: () => `heard-${randomBytes(4).toString('hex')}`,
    now: () => new Date(),
  }
}
