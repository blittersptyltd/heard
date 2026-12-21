import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { whoIsDevice } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { encryptSecret } from '@/lib/server/secrets'
import { wakeConfig } from '@/lib/server/grokbot-wake'

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('configure'), config: wakeConfig }).strict(),
  z
    .object({
      action: z.literal('sync'),
      wakeId: z.string().uuid().optional(),
      lastSyncedAt: z.number().int().positive().max(8640000000000000),
    })
    .strict(),
  z.object({ action: z.literal('disable') }).strict(),
  z.object({ action: z.literal('status') }).strict(),
])
const result = (state: string, status = 200) =>
  NextResponse.json({ state }, { status, headers: { 'Cache-Control': 'no-store' } })

// No registration or room selection here. Operator provisioning pins the room,
// user and Matrix device. The routine's sender key is write-only.
export async function POST(req: NextRequest) {
  try {
    const me = await whoIsDevice(req)
    if (!me?.deviceId) return result('unauthorised', 401)
    const db = createAdminClient()
    const { data: pilot, error } = await db
      .from('grokbot_wake_pilots')
      .select('state,activated_at')
      .eq('user_id', me.userId)
      .eq('device_id', me.deviceId)
      .eq('enabled', true)
      .maybeSingle()
    if (error) return result('unavailable', 503)
    if (!pilot) return result('not_enrolled', 403)
    const parsed = input.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return result('invalid_input', 400)
    const body = parsed.data
    if (body.action === 'status') return result(pilot.activated_at ? pilot.state : 'unconfigured')
    if (body.action === 'sync') {
      const { data, error } = await db.rpc('confirm_grokbot_sync', {
        p_user: me.userId,
        p_device: me.deviceId,
        p_ticket: body.wakeId ?? null,
        p_sync: new Date(body.lastSyncedAt).toISOString(),
      })
      return error ? result('unavailable', 503) : data ? result('recorded') : result('stale', 409)
    }
    const enable = body.action === 'configure'
    const { data: updated, error: writeError } = await db
      .from('grokbot_wake_pilots')
      .update({
        config_ciphertext: enable ? encryptSecret(JSON.stringify(body.config)) : null,
        activated_at: enable ? new Date().toISOString() : null,
        state: 'idle',
        wake_id: null,
        synced_at: null,
        accepted_at: null,
        attempts: 0,
        started_at: null,
      })
      .eq('user_id', me.userId)
      .eq('device_id', me.deviceId)
      .eq('enabled', true)
      .select('user_id')
      .maybeSingle()
    if (writeError || !updated) return result('unavailable', 503)
    return result(enable ? 'configured' : 'disabled')
  } catch {
    return result('unavailable', 503)
  }
}
