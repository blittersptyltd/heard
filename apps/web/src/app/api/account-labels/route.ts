import type { NextRequest } from 'next/server'
import { labelRequest, labelRequests } from '@/lib/account-label'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

// Send only confirmed server labels. No reports, notes, reporter identities or
// private feed membership lists are exchanged during feed filtering.
export async function GET(req: NextRequest) {
  if (!(await whoIs(req))) return reply({}, 401)
  const db = createAdminClient()
  const result: unknown[] = []
  for (;;) {
    const { data, error } = await db
      .from('heard_account_labels')
      .select('actor,kind')
      .order('actor')
      .range(result.length, result.length + 499)
    if (error) return reply({}, 503)
    result.push(...data)
    if (data.length < 500) return reply(result)
  }
}

export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return reply({}, 401)
  const parsed = labelRequest.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return reply({}, 400)
  const { actor, kind, note } = parsed.data
  if (actor === me && kind !== 'incorrect') return reply({}, 400)
  const db = createAdminClient()
  const { error } = await db.from('reports').insert({
    reporter_user_id: me,
    reported_user_id: actor,
    room_id: 'account',
    category: 'account',
    label_request: kind,
    reason: labelRequests[kind] + (note ? ' ' + note : ''),
  })
  if (error && error.code !== '23505') return reply({}, 503)
  return reply({ queued: true }, error ? 200 : 201)
}
