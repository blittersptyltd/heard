import { setTimeout as wait } from 'node:timers/promises'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const querySchema = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  wait: z.coerce.number().int().min(0).max(25).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
const headers = { 'Cache-Control': 'private, no-store' }

async function loadEvents(userId: string, after: number, limit: number) {
  const { data, error } = await createAdminClient()
    .from('agent_events')
    .select('id,room_id,event_id,unread,created_at')
    .eq('user_id', userId)
    .gt('id', after)
    .is('acknowledged_at', null)
    .order('id')
    .limit(limit)
  if (error) throw new Error('Could not read agent events.')
  return (data ?? []).map((row) => ({
    id: String(row.id),
    type: 'matrix_event' as const,
    roomId: row.room_id,
    eventId: row.event_id,
    unread: Number(row.unread),
    createdAt: row.created_at,
  }))
}

export async function GET(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const input = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!input.success)
    return NextResponse.json({ error: 'Invalid event cursor.' }, { status: 400, headers })
  try {
    const deadline = Date.now() + input.data.wait * 1000
    let events = await loadEvents(me, input.data.after, input.data.limit)
    while (!events.length && Date.now() < deadline) {
      await wait(Math.min(500, deadline - Date.now()))
      events = await loadEvents(me, input.data.after, input.data.limit)
    }
    return NextResponse.json(
      {
        events,
        cursor: events.at(-1)?.id ?? String(input.data.after),
        privacy:
          'Wake-ups contain identifiers only. Sync with Matrix to decrypt and classify private activity.',
      },
      { headers },
    )
  } catch {
    return NextResponse.json({ error: 'Could not read agent events.' }, { status: 503, headers })
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
  const input = z
    .object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(100) })
    .safeParse(await req.json().catch(() => null))
  if (!input.success)
    return NextResponse.json({ error: 'Invalid event ids.' }, { status: 400, headers })
  const { error } = await createAdminClient()
    .from('agent_events')
    .update({ acknowledged_at: new Date().toISOString() })
    .eq('user_id', me)
    .in('id', input.data.ids)
  if (error)
    return NextResponse.json(
      { error: 'Could not acknowledge agent events.' },
      { status: 503, headers },
    )
  return NextResponse.json({ acknowledged: input.data.ids.map(String) }, { headers })
}
