import { setTimeout as wait } from 'node:timers/promises'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import {
  AGENT_EVENT_COLUMNS,
  agentEventEnvelope,
  agentEventFromRow,
} from '@/lib/server/agent-events'
import { createAdminClient } from '@/lib/server/supabase-admin'

const querySchema = z.object({
  after: z.coerce.number().int().nonnegative().default(0),
  wait: z.coerce.number().int().min(0).max(25).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})
const headers = { 'Cache-Control': 'private, no-store' }
/** SDK 0.3.11 sends numeric ids; newer clients may acknowledge by notification id. */
const acknowledgeSchema = z
  .object({
    ids: z.array(z.coerce.number().int().positive()).max(100).optional(),
    notificationIds: z.array(z.string().uuid()).max(100).optional(),
  })
  .refine((value) => (value.ids?.length ?? 0) + (value.notificationIds?.length ?? 0) > 0)
  .refine((value) => (value.ids?.length ?? 0) + (value.notificationIds?.length ?? 0) <= 100)

async function loadEvents(userId: string, after: number, limit: number) {
  const { data, error } = await createAdminClient()
    .from('agent_events')
    .select(AGENT_EVENT_COLUMNS)
    .eq('user_id', userId)
    .gt('id', after)
    .is('acknowledged_at', null)
    .order('id')
    .limit(limit)
  if (error) throw new Error('Could not read agent events.')
  return (data ?? []).map((row) => agentEventEnvelope(agentEventFromRow(row)))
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
          'Wake-ups contain identifiers and a server-visible reason only, never message text. Sync with Matrix to decrypt, confirm mentions and classify private activity. Deduplicate by notificationId.',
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
  const input = acknowledgeSchema.safeParse(await req.json().catch(() => null))
  if (!input.success)
    return NextResponse.json({ error: 'Invalid event ids.' }, { status: 400, headers })
  const { ids = [], notificationIds = [] } = input.data
  const db = createAdminClient()
  // Acknowledging is idempotent: a retried request with the same ids changes nothing more.
  const results = await Promise.all([
    ids.length
      ? db
          .from('agent_events')
          .update({ acknowledged_at: new Date().toISOString() })
          .eq('user_id', me)
          .in('id', ids)
          .is('acknowledged_at', null)
      : { error: null },
    notificationIds.length
      ? db
          .from('agent_events')
          .update({ acknowledged_at: new Date().toISOString() })
          .eq('user_id', me)
          .in('notification_id', notificationIds)
          .is('acknowledged_at', null)
      : { error: null },
  ])
  if (results.some((result) => result.error))
    return NextResponse.json(
      { error: 'Could not acknowledge agent events.' },
      { status: 503, headers },
    )
  return NextResponse.json(
    {
      acknowledged: ids.map(String),
      ...(notificationIds.length ? { acknowledgedNotifications: notificationIds } : {}),
    },
    { headers },
  )
}
