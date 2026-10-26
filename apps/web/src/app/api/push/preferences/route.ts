import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { DEFAULT_PUSH_PREFERENCES, pushPreferencesSchema } from '@/lib/push-preferences'

export async function GET(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const { data, error } = await createAdminClient()
      .from('push_preferences')
      .select('dms,comments,likes')
      .eq('user_id', me)
      .maybeSingle()
    if (error) throw new Error('preferences_unavailable')
    return NextResponse.json(data ? pushPreferencesSchema.parse(data) : DEFAULT_PUSH_PREFERENCES)
  } catch {
    return NextResponse.json({ error: 'preferences_unavailable' }, { status: 503 })
  }
}

export async function PUT(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = pushPreferencesSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const { error } = await createAdminClient()
      .from('push_preferences')
      .upsert({ user_id: me, ...parsed.data })
    if (error) throw new Error('preferences_unavailable')
    return NextResponse.json(parsed.data)
  } catch {
    return NextResponse.json({ error: 'preferences_unavailable' }, { status: 503 })
  }
}
