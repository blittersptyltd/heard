import 'server-only'
import { parsePhoneNumberFromString } from 'libphonenumber-js/max'
import { deliveryProviders } from '../delivery-providers'
import { securityStore } from './security-store'
import { deliver } from './delivery'
import { invitationEmail } from './invitation-email'
import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { operatorDeps } from '@/lib/server/operator-deps'
import { decryptSecret } from '@/lib/server/secrets'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { type DirectInviteDeps, type InviteRow } from '@/lib/server/invites'

function inviteOrigin() {
  const origin = serverEnv().ACCOUNT_SECURITY_APP_URL
  if (!origin) return null
  const app = new URL(origin)
  if (
    app.username ||
    app.password ||
    (app.protocol !== 'https:' &&
      !(app.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(app.hostname)))
  )
    return null
  return app
}

function sign(parts: string[]) {
  return createHmac('sha256', serverEnv().APP_ENCRYPTION_KEY)
    .update(JSON.stringify(parts))
    .digest('hex')
}

// Return only the sender's outstanding receipts. Never include the signup token.
export async function pendingInvitations(userId: string) {
  const { data, error } = await createAdminClient()
    .from('invites')
    .select('sent_at, sent_label, expires_at')
    .eq('created_by', userId)
    .gt('uses_left', 0)
    .gt('expires_at', new Date().toISOString())
    .not('sent_at', 'is', null)
    .order('sent_at', { ascending: false })
  if (error) throw new Error('Could not load pending invitations')
  return data ?? []
}

export function inviteDeps(): DirectInviteDeps {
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
    async recordSent(userId, code, label) {
      const { error } = await db
        .from('invites')
        .update({ sent_at: new Date().toISOString(), sent_label: label })
        .eq('created_by', userId)
        .eq('code', code)
      if (error) throw new Error('Could not record invitation')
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
    tokenFor: (userId, destination, requestId, channel) =>
      sign([channel + '-invite', userId, destination, requestId]),
    async prepareSms(userId, phone) {
      const parsed = parsePhoneNumberFromString(phone, { extract: false })
      if (
        !parsed?.isValid() ||
        parsed.number !== phone ||
        !['MOBILE', 'FIXED_LINE_OR_MOBILE'].includes(parsed.getType() ?? '')
      )
        return { error: 'invalid_input' }
      const app = inviteOrigin()
      const config = await operatorDeps().provider('sms')
      if (!app || !config?.enabled || !deliveryProviders.sms.some((p) => p === config.provider))
        return { error: 'sms_unavailable' }

      // Use separate, opaque buckets. Never store a recipient number in the rate table.
      const { rate } = securityStore()
      if (!(await rate(sign(['invite-sms-sender', userId]), 20, 86400)))
        return { error: 'too_many_invites' }
      if (
        !(await rate(sign(['invite-sms-cooldown', phone]), 1, 60)) ||
        !(await rate(sign(['invite-sms-recipient', phone]), 3, 86400))
      )
        return { error: 'sms_throttled' }

      return {
        async send(token) {
          const link = new URL('/signup', app)
          link.searchParams.set('invite', token)
          const result = await deliver(
            config.provider,
            config.sender,
            decryptSecret(config.encrypted_key),
            {
              id: 'heard-invite-' + token,
              to: phone,
              text: `You're invited to Heard. Join within 7 days: ${link}`,
            },
          )
          return result.status
        },
      }
    },
    async sendEmail(email, token) {
      const config = await operatorDeps().provider('email')
      const app = inviteOrigin()
      if (!config?.enabled || !app) throw new Error('email_unavailable')
      const sender = config.sender.trim()
      if (
        !z.string().email().safeParse(sender).success ||
        (app.hostname === 'heardme.app' && !sender.toLowerCase().endsWith('@heardme.app'))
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
