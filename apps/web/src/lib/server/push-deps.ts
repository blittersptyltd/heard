import 'server-only'
import webpush from 'web-push'
import { serverEnv } from './env'
import { createAdminClient } from './supabase-admin'
import type { PushDeps, PushSubscriptionRow } from './push'

export function realPushDeps(): PushDeps {
  const env = serverEnv()
  const publicKey = process.env['NEXT_PUBLIC_VAPID_PUBLIC_KEY'] ?? ''
  webpush.setVapidDetails(env.VAPID_SUBJECT, publicKey, env.VAPID_PRIVATE_KEY)
  const db = createAdminClient()
  return {
    async find(pushkeys) {
      const { data, error } = await db
        .from('push_subscriptions')
        .select('pushkey,user_id,endpoint,p256dh,auth')
        .in('pushkey', pushkeys)
      if (error) throw new Error(error.message)
      return (data ?? []) as PushSubscriptionRow[]
    },
    async send(sub, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 },
        )
        return 'ok'
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode
        return status === 404 || status === 410 ? 'gone' : 'error'
      }
    },
    async touch(pushkey) {
      await db
        .from('push_subscriptions')
        .update({ last_used: new Date().toISOString() })
        .eq('pushkey', pushkey)
    },
    async remove(pushkey) {
      await db.from('push_subscriptions').delete().eq('pushkey', pushkey)
    },
  }
}
