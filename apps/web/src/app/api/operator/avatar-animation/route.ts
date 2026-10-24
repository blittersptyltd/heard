import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { isOperator } from '@/lib/server/operator'
import { serverEnv } from '@/lib/server/env'
import { animationSettingsSchema, AnimationError } from '@/lib/server/avatar-animation'
import { animationDeps } from '@/lib/server/avatar-animation-deps'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { encryptSecret } from '@/lib/server/secrets'
const HEADERS = { 'Cache-Control': 'no-store' }
async function authorize(req: NextRequest) {
  const user = await whoIs(req)
  if (!user) throw new AnimationError(401, 'Please sign in.')
  if (!isOperator(user, serverEnv().OPERATOR_USER_IDS))
    throw new AnimationError(403, 'This area is for heard operators.')
  return user
}
function fail(error: unknown) {
  if (error instanceof SyntaxError)
    return NextResponse.json({ error: 'Invalid JSON.' }, { status: 400, headers: HEADERS })
  if (!(error instanceof AnimationError))
    console.error('avatar animation settings failed', { kind: 'service_error' })
  return NextResponse.json(
    {
      error:
        error instanceof AnimationError
          ? error.message
          : 'Could not save animation settings. Check the service setup.',
    },
    { status: error instanceof AnimationError ? error.status : 503, headers: HEADERS },
  )
}
export async function GET(req: NextRequest) {
  try {
    await authorize(req)
    const config = await animationDeps().config()
    return NextResponse.json(
      {
        configured: !!config,
        provider: config ? (config.provider ?? 'fal') : 'google',
        enabled: config?.enabled ?? false,
        perUserDaily: config?.per_user_daily ?? 2,
        globalDaily: config?.global_daily ?? 20,
      },
      { headers: HEADERS },
    )
  } catch (error) {
    return fail(error)
  }
}
export async function POST(req: NextRequest) {
  try {
    const user = await authorize(req)
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new AnimationError(415, 'JSON is required.')
    const raw = await req.text()
    if (raw.length > 4096) throw new AnimationError(413, 'Request is too large.')
    const parsed = animationSettingsSchema.safeParse(JSON.parse(raw))
    if (!parsed.success) throw new AnimationError(400, 'Check the animation settings.')
    const input = parsed.data
    const existing = await animationDeps().config()
    if (!input.apiKey && (!existing || (existing.provider ?? 'fal') !== input.provider))
      throw new AnimationError(400, 'Add an API key for the selected provider first.')
    if (input.apiKey && (input.apiKey.length < 16 || /\s/.test(input.apiKey)))
      throw new AnimationError(400, 'Enter a valid API key.')
    const db = createAdminClient()
    const { error } = await db.from('avatar_animation_settings').upsert({
      id: true,
      provider: input.provider,
      encrypted_key: input.apiKey ? encryptSecret(input.apiKey) : existing!.encrypted_key,
      enabled: input.enabled,
      per_user_daily: input.perUserDaily,
      global_daily: input.globalDaily,
      updated_at: new Date().toISOString(),
    })
    if (error) throw new Error('animation_config_write_failed')
    const audit = await db
      .from('admin_audit')
      .insert({ actor: user, action: 'avatar_animation.save', target: input.provider })
    if (audit.error) console.error('avatar animation audit failed', { kind: 'audit_write' })
    return NextResponse.json({ message: 'Animation settings saved.' }, { headers: HEADERS })
  } catch (error) {
    return fail(error)
  }
}
