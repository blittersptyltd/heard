import 'server-only'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'
import { serverEnv } from './env'
import { realPushDeps } from './push-deps'
import { securityStore } from './security-store'
import type { DeviceApprovalDeps } from './device-approval'

const rowSchema = z.object({
  id: z.string().uuid(),
  device_id: z.string(),
  display_name: z.string(),
  created_at: z.string(),
  expires_at: z.string(),
  resolved_at: z.string().nullable(),
})
function request(row: unknown) {
  const value = rowSchema.parse(row)
  return {
    id: value.id,
    deviceId: value.device_id,
    displayName: value.display_name,
    ts: Date.parse(value.created_at),
    expiresAt: Date.parse(value.expires_at),
  }
}
export function realDeviceApprovalDeps(authorization: string): DeviceApprovalDeps {
  const db = createAdminClient()
  return {
    async devices() {
      const response = await fetch(`${serverEnv().HOMESERVER_URL}/_matrix/client/v3/devices`, {
        headers: { authorization },
        cache: 'no-store',
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new Error('Could not verify account devices.')
      return z
        .object({
          devices: z.array(
            z.object({
              device_id: z.string(),
              display_name: z.string().optional(),
            }),
          ),
        })
        .parse(await response.json())
        .devices.map((device) => ({
          deviceId: device.device_id,
          displayName: device.display_name?.trim().slice(0, 255) || 'Unknown device',
        }))
    },
    async reserve(userId, deviceId, name) {
      const { data, error } = await db.rpc('request_device_approval', {
        p_user: userId,
        p_device: deviceId,
        p_name: name,
      })
      if (error) throw new Error('Could not save approval request.')
      const row = z.array(rowSchema).parse(data)[0]
      return row && !row.resolved_at ? request(row) : null
    },
    async pending(userId) {
      const { data, error } = await db
        .from('device_approval_requests')
        .select('*')
        .eq('user_id', userId)
        .is('resolved_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(20)
      if (error) throw new Error('Could not load approval requests.')
      return (data ?? []).map(request)
    },
    async resolve(userId, id) {
      const { error } = await db
        .from('device_approval_requests')
        .update({ resolved_at: new Date().toISOString() })
        .eq('user_id', userId)
        .eq('id', id)
      if (error) throw new Error('Could not dismiss approval request.')
    },
    async subscriptions(userId) {
      const { data, error } = await db
        .from('push_subscriptions')
        .select('pushkey,user_id,device_id,endpoint,p256dh,auth')
        .eq('user_id', userId)
      if (error) throw new Error('Could not load notification devices.')
      return data ?? []
    },
    rate: (userId) => securityStore().rate(`device-approval:${userId}`, 6, 60),
    push: realPushDeps(),
    now: Date.now,
  }
}
