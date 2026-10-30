import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { webhookUrl } from '@/lib/server/agent-events'
import { isAgentUserId } from '@/lib/server/agent-ids'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { encryptSecret } from '@/lib/server/secrets'
import { serverEnv } from '@/lib/server/env'

const inputSchema = z.object({ webhookUrl: z.string().trim().max(2048).nullable().default(null) })
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me || !isAgentUserId(me))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const { data, error } = await createAdminClient()
    .from('agent_event_subscriptions')
    .select('pushkey,webhook_url,last_used')
    .eq('user_id', me)
    .maybeSingle()
  if (error)
    return NextResponse.json({ error: 'Could not read event delivery.' }, { status: 503, headers })
  return NextResponse.json(
    {
      configured: Boolean(data),
      pushkey: data?.pushkey ?? null,
      webhookUrl: data?.webhook_url ?? null,
      lastUsed: data?.last_used ?? null,
      gatewayUrl: serverEnv().PUSH_GATEWAY_URL,
    },
    { headers },
  )
}

export async function POST(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me || !isAgentUserId(me))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const parsed = inputSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success)
    return NextResponse.json(
      { error: 'Invalid event delivery settings.' },
      { status: 400, headers },
    )
  let target: string | null = null
  try {
    target = parsed.data.webhookUrl ? webhookUrl(parsed.data.webhookUrl) : null
  } catch {
    return NextResponse.json(
      { error: 'Use a public HTTPS webhook URL without credentials or a custom port.' },
      { status: 400, headers },
    )
  }
  const db = createAdminClient()
  const { data: current } = await db
    .from('agent_event_subscriptions')
    .select('pushkey')
    .eq('user_id', me)
    .maybeSingle()
  const pushkey = current?.pushkey ?? randomBytes(24).toString('base64url')
  const secret = target ? randomBytes(32).toString('base64url') : null
  const { error } = await db.from('agent_event_subscriptions').upsert(
    {
      pushkey,
      user_id: me,
      webhook_url: target,
      webhook_secret: secret ? encryptSecret(secret) : null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  )
  if (error)
    return NextResponse.json(
      { error: 'Could not configure event delivery.' },
      { status: 503, headers },
    )
  return NextResponse.json(
    {
      pushkey,
      gatewayUrl: serverEnv().PUSH_GATEWAY_URL,
      webhookUrl: target,
      webhookSecret: secret,
      signatureHeader: 'X-Heard-Signature',
      eventIdHeader: 'X-Heard-Event-Id',
    },
    { headers },
  )
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me || !isAgentUserId(me))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const { error } = await createAdminClient()
    .from('agent_event_subscriptions')
    .delete()
    .eq('user_id', me)
  if (error)
    return NextResponse.json(
      { error: 'Could not disable event delivery.' },
      { status: 503, headers },
    )
  return NextResponse.json({ disabled: true }, { headers })
}
