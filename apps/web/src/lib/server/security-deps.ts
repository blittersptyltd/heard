import 'server-only'
import { z } from 'zod'
import { serverEnv } from './env'
import { encryptSecret, decryptSecret } from './secrets'
import { operatorDeps } from './operator-deps'
import { kudosityAuthorization, kudosityDelivery } from './kudosity'
import { matrixServerFetch } from './matrix-fetch'
import { securityStore } from './security-store'
import { createAdminClient } from './supabase-admin'
import { SecurityError, type SecurityDeps } from './security'

const SESSION = z
  .object({ user_id: z.string(), device_id: z.string(), access_token: z.string() })
  .passthrough()
export function securityDeps(): SecurityDeps {
  const env = serverEnv()
  return {
    store: securityStore(),
    hashKey: env.APP_ENCRYPTION_KEY,
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    serverName: process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost',
    now: Date.now,
    async auditRecovery(userId) {
      const { error } = await createAdminClient().from('admin_audit').insert({
        actor: 'infrastructure-operator',
        action: 'security.operator_recovery',
        target: userId,
      })
      if (error) throw new Error('recovery_audit_failed')
    },
    async login(userId, password, deviceId) {
      const response = await matrixServerFetch('/_matrix/client/v3/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'm.login.password',
          identifier: { type: 'm.id.user', user: userId },
          password,
          ...(deviceId ? { device_id: deviceId } : {}),
          initial_device_display_name: 'heard',
        }),
      })
      if (!response.ok) throw new SecurityError(401, 'Wrong username, email or password.')
      if (!response.headers.get('content-type')?.includes('application/json'))
        throw new Error('matrix_invalid_response')
      return SESSION.parse(await response.json())
    },
    async logout(token) {
      const response = await matrixServerFetch('/_matrix/client/v3/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!response.ok) throw new Error('matrix_logout_failed')
    },
    async resetPassword(userId, password) {
      if (!env.HOMESERVER_ADMIN_ACCESS_TOKEN) throw new Error('matrix_admin_unavailable')
      const response = await matrixServerFetch(
        `/_synapse/admin/v1/reset_password/${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.HOMESERVER_ADMIN_ACCESS_TOKEN}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ new_password: password, logout_devices: false }),
        },
      )
      if (!response.ok) throw new Error('matrix_password_reset_failed')
    },
    async smsDelivery(messageId) {
      const config = await operatorDeps().provider('kudosity')
      if (!config?.enabled) throw new SecurityError(503, 'SMS delivery status unavailable.')
      return kudosityDelivery(JSON.parse(decryptSecret(config.encrypted_key)), messageId)
    },
    async send(channel, to, code, resetChallengeId) {
      const config = await operatorDeps().provider(channel === 'email' ? 'resend' : 'kudosity')
      if (!config?.enabled)
        throw new SecurityError(
          503,
          `${channel === 'email' ? 'Email' : 'SMS'} delivery is unavailable. Try again later.`,
        )
      const key = decryptSecret(config.encrypted_key)
      let message = `Your heard security code is ${code}. It expires in 10 minutes. Do not share it.`
      if (channel === 'email' && resetChallengeId && env.ACCOUNT_SECURITY_APP_URL) {
        const url = new URL('/reset-password', env.ACCOUNT_SECURITY_APP_URL)
        url.searchParams.set('challenge', resetChallengeId)
        message += `\n\nOpen this page and enter the code above to reset your password:\n${url}\n\nThis link and code belong together. If you requested another code, use the link in that email.`
      }
      const response = await fetch(
        channel === 'email'
          ? 'https://api.resend.com/emails'
          : 'https://api.transmitsms.com/send-sms.json',
        {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
          headers:
            channel === 'email'
              ? { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
              : {
                  Authorization: kudosityAuthorization(JSON.parse(key)),
                  'Content-Type': 'application/x-www-form-urlencoded',
                  Accept: 'application/json',
                },
          body:
            channel === 'email'
              ? JSON.stringify({
                  from: config.sender,
                  to: [to],
                  subject: 'Your heard security code',
                  text: message,
                })
              : new URLSearchParams({
                  to: to.replace(/^\+/, ''),
                  message,
                  ...(config.sender ? { from: config.sender } : {}),
                }).toString(),
        },
      )
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new SecurityError(503, 'Could not send a code. Try again later.')
      const data: unknown = await response.json()
      const accepted =
        channel === 'email'
          ? z.object({ id: z.string().min(1) }).safeParse(data).success
          : z.object({ error: z.object({ code: z.literal('SUCCESS') }) }).safeParse(data).success
      if (!accepted) throw new SecurityError(503, 'Could not send a code. Try again later.')
      if (channel === 'sms') {
        const receipt = z.object({ message_id: z.number().int().positive().safe() }).safeParse(data)
        return receipt.success ? receipt.data.message_id : undefined
      }
    },
  }
}
