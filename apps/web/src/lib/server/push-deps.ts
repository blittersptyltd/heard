import 'server-only'
import webpush from 'web-push'
import { createHash } from 'node:crypto'
import { DEFAULT_PUSH_PREFERENCES, pushPreferencesSchema } from '../push-preferences'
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
    async preferences(userId) {
      const { data, error } = await db
        .from('push_preferences')
        .select('dms,comments,likes')
        .eq('user_id', userId)
        .maybeSingle()
      if (error) throw new Error('Could not load push preferences.')
      return data ? pushPreferencesSchema.parse(data) : DEFAULT_PUSH_PREFERENCES
    },
    async claim(pushkey, eventId) {
      const { data, error } = await db.rpc('claim_push_delivery', {
        p_pushkey: pushkey,
        p_event_id: eventId,
      })
      if (error || !['claimed', 'delivered', 'busy'].includes(data))
        throw new Error('Could not reserve push delivery.')
      return data as 'claimed' | 'delivered' | 'busy'
    },
    async complete(pushkey, eventId) {
      const { error } = await db
        .from('push_deliveries')
        .update({ delivered_at: new Date().toISOString() })
        .eq('pushkey', pushkey)
        .eq('event_id', eventId)
      if (error) throw new Error('Could not record push delivery.')
    },
    async release(pushkey, eventId) {
      const { error } = await db
        .from('push_deliveries')
        .delete()
        .eq('pushkey', pushkey)
        .eq('event_id', eventId)
        .is('delivered_at', null)
      if (error) throw new Error('Could not release push delivery.')
    },
    async send(sub, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          {
            TTL:
              payload.kind === 'device_approval'
                ? Math.max(0, Math.min(600, Math.ceil((payload.expiresAt - Date.now()) / 1000)))
                : 60 * 60,
            timeout: 10_000,
            topic: createHash('sha256').update(payload.eventId).digest('base64url').slice(0, 32),
          },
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
