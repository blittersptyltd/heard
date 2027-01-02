import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { OperatorError } from '@/lib/server/operator'
import { whoIs } from '@/lib/server/matrix-auth'
import { authorizeOperator } from '@/lib/server/operator-access'
import { createAdminClient } from '@/lib/server/supabase-admin'

const REPORT = z.object({
  roomId: z.string().min(1).max(255),
  eventId: z.string().max(2048).optional(),
  category: z.literal('automation').optional(),
  reportedUserId: z.union([
    z
      .string()
      .regex(/^@[^:]+:.+$/)
      .max(255),
    z.url({ protocol: /^https$/ }).max(2048),
  ]),
  reason: z.string().trim().min(1).max(1000),
})

/** Anyone signed in can report. The body carries ids and a reason, never message content. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = REPORT.safeParse(await req.json().catch(() => null))
  if (!parsed.success || (parsed.data.category && !parsed.data.eventId))
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const { category, roomId, eventId, reportedUserId } = parsed.data
    if (roomId === 'fediverse') {
      if (!eventId || !reportedUserId.startsWith('https://'))
        return NextResponse.json({}, { status: 400 })
      const { data } = await createAdminClient()
        .from('activitypub_remote_posts')
        .select('object_id,activitypub_subscriptions!inner(reader,state)')
        .eq('activitypub_subscriptions.reader', me.slice(1).split(':')[0])
        .eq('activitypub_subscriptions.state', 'accepted')
        .eq('author', reportedUserId)
        .eq('object_id', eventId!)
        .eq('withdrawn', false)
        .limit(1)
        .throwOnError()
      if (!data.length) return NextResponse.json({ error: 'post_unavailable' }, { status: 404 })
    } else if (category && (!reportedUserId.startsWith('@') || !eventId?.startsWith('$'))) {
      return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
    }
    const { error } = await createAdminClient()
      .from('reports')
      .insert({
        reporter_user_id: me,
        reported_user_id: parsed.data.reportedUserId,
        room_id: parsed.data.roomId,
        event_id: parsed.data.eventId ?? null,
        reason: parsed.data.reason,
        ...(parsed.data.category && { category: parsed.data.category }),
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
  try {
    await authorizeOperator(req)
    const { data, error } = await createAdminClient()
      .from('reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw new Error(error.message)
    return NextResponse.json({ reports: data ?? [] }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    if (error instanceof OperatorError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: { 'Cache-Control': 'no-store' } },
      )
    console.error('reports list failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
