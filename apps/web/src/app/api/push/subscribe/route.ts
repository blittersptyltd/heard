import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { whoIs, whoIsDevice } from '@/lib/server/matrix-auth'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'

const SUBSCRIPTION = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({ p256dh: z.string().min(10).max(512), auth: z.string().min(5).max(512) }),
})

/** Stores a browser's push subscription and hands back the pushkey to register with the homeserver. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const identity = await whoIsDevice(req)
  if (!identity?.deviceId) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const me = identity.userId
  const parsed = SUBSCRIPTION.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const db = createAdminClient()
    const { data: existing } = await db
      .from('push_subscriptions')
      .select('pushkey')
      .eq('endpoint', parsed.data.endpoint)
      .maybeSingle<{ pushkey: string }>()
    const pushkey = existing?.pushkey ?? randomBytes(24).toString('base64url')
    const { error } = await db.from('push_subscriptions').upsert({
      pushkey,
      user_id: me,
      device_id: identity.deviceId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    })
    if (error) throw new Error(error.message)
    return NextResponse.json({ pushkey, gatewayUrl: serverEnv().PUSH_GATEWAY_URL })
  } catch (error) {
    console.error('push subscribe failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const pushkey = req.nextUrl.searchParams.get('pushkey') ?? ''
  if (!pushkey) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  await createAdminClient()
    .from('push_subscriptions')
    .delete()
    .eq('pushkey', pushkey)
    .eq('user_id', me)
  return NextResponse.json({ ok: true })
}
