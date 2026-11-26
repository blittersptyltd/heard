import { NextRequest, NextResponse } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
const headers = { 'Cache-Control': 'no-store' }
export async function GET(req: NextRequest) {
  try {
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ targets: [] }, { headers })
    const { data, error } = await createAdminClient()
      .from('liven_connector_bindings')
      .select('target_user_id,room_id')
      .eq('owner_user_id', actor)
      .gt('verified_until', new Date().toISOString())
      .limit(100)
    if (error) throw error
    const targets: { userId: string; kind: 'human' | 'managed_agent'; roomId?: string }[] = []
    if ((await deps.canControl(actor, actor)) === 'human')
      targets.push({ userId: actor, kind: 'human' })
    for (const row of data ?? []) {
      if ((await deps.canControl(actor, row.target_user_id)) === 'managed_agent')
        targets.push({ userId: row.target_user_id, kind: 'managed_agent', roomId: row.room_id })
    }
    const social = await createAdminClient()
      .from('liven_social_bindings')
      .select('target_user_id')
      .eq('owner_user_id', actor)
      .gt('verified_until', new Date().toISOString())
      .limit(100)
    if (social.error) throw social.error
    for (const row of social.data ?? []) {
      if (
        !targets.some((t) => t.userId === row.target_user_id) &&
        (await deps.canControl(actor, row.target_user_id)) === 'managed_agent'
      )
        targets.push({ userId: row.target_user_id, kind: 'managed_agent' })
    }
    return NextResponse.json({ targets }, { headers })
  } catch {
    return NextResponse.json({ error: 'Could not load profiles' }, { status: 503, headers })
  }
}
