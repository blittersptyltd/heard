import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'

const REPORT = z.object({
  roomId: z.string().min(1).max(255),
  eventId: z.string().max(255).optional(),
  reportedUserId: z.string().regex(/^@[^:]+:.+$/),
  reason: z.string().trim().min(1).max(1000),
})

function isOperator(userId: string): boolean {
  return serverEnv()
    .OPERATOR_USER_IDS.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .includes(userId)
}

/** Anyone signed in can report. The body carries ids and a reason, never message content. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = REPORT.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const { error } = await createAdminClient()
      .from('reports')
      .insert({
        reporter_user_id: me,
        reported_user_id: parsed.data.reportedUserId,
        room_id: parsed.data.roomId,
        event_id: parsed.data.eventId ?? null,
        reason: parsed.data.reason,
      })
    if (error) throw new Error(error.message)
    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (error) {
    console.error('report failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}

/** Operators only. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  if (!isOperator(me)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  try {
    const { data, error } = await createAdminClient()
      .from('reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    return NextResponse.json({ reports: data ?? [] })
  } catch (error) {
    console.error('reports list failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
