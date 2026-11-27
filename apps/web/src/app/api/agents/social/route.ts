import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const headers = { 'Cache-Control': 'no-store' }

/** Directory metadata only. A stopped connector still belongs in its manager's settings. */
export async function GET(req: NextRequest) {
  const owner = await whoIs(req)
  if (!owner) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const { data, error } = await createAdminClient()
    .from('liven_social_bindings')
    .select('target_user_id')
    .eq('owner_user_id', owner)
  if (error)
    return NextResponse.json({ error: 'Could not load social personas' }, { status: 503, headers })
  return NextResponse.json({ userIds: data.map((row) => row.target_user_id) }, { headers })
}
