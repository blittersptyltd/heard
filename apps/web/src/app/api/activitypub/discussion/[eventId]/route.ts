import { type NextRequest } from 'next/server'
import { z } from 'zod'
import { objectId, owner } from '@/lib/server/activitypub/protocol'
import { queueReply, replyInput } from '@/lib/server/activitypub/persona-replies'
import { whoIs } from '@/lib/server/matrix-auth'
import { pilot } from '@/lib/server/activitypub/store'
import { publicPhoto } from '@/lib/server/activitypub/source'
import { createAdminClient } from '@/lib/server/supabase-admin'

export async function GET(_req: Request, route: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await route.params
  if (!/^\$[\w-]{1,255}$/.test(eventId)) return new Response(null, { status: 404 })
  const p = await pilot()
  if (!p?.enabled || !(await publicPhoto(p.room_id, eventId, Date.parse(p.enabled_at))))
    return new Response(null, { status: 404 })
  const { data, error } = await createAdminClient().rpc('activitypub_discussion', {
    p_event: eventId,
  })
  if (error) return new Response(null, { status: 503 })
  return Response.json(
    { ...data, objectUrl: objectId(eventId) },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

const actions = z.discriminatedUnion('action', [
  replyInput,
  z.object({
    action: z.literal('report'),
    actor: z.string().max(2048),
    object: z.string().max(1600),
    reason: z.string().trim().min(1).max(1000),
  }),
  z.object({
    action: z.literal('block'),
    actor: z.string().max(2048),
    object: z.string().max(1600),
  }),
])

export async function POST(req: NextRequest, route: { params: Promise<{ eventId: string }> }) {
  const user = await whoIs(req)
  if (!user) return new Response(null, { status: 401 })
  const p = await pilot()
  if (!p?.enabled) return new Response(null, { status: 404 })
  const input = actions.safeParse(await req.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const change = input.data
  if (change.action === 'block' && user !== owner && user !== p.discussion_moderator)
    return new Response(null, { status: 403 })
  const { eventId } = await route.params
  if (change.action === 'reply') {
    if (user !== owner) return new Response(null, { status: 403 })
    try {
      return new Response(null, { status: await queueReply(p, eventId, change) })
    } catch {
      return new Response(null, { status: 503 })
    }
  }
  const db = createAdminClient()
  const { data: reply } = await db
    .from('activitypub_interactions')
    .select('object_id')
    .eq('event_id', eventId)
    .eq('actor', change.actor)
    .eq('object_id', change.object)
    .eq('kind', 'reply')
    .eq('withdrawn', false)
    .not('body', 'is', null)
    .maybeSingle()
    .throwOnError()
  if (!reply || !(await publicPhoto(p.room_id, eventId, Date.parse(p.enabled_at))))
    return new Response(null, { status: 404 })
  if (change.action === 'report') {
    await db
      .from('reports')
      .insert({
        reporter_user_id: user,
        reported_user_id: change.actor,
        room_id: p.room_id,
        event_id: change.object,
        reason: change.reason,
      })
      .throwOnError()
  } else {
    await db
      .from('activitypub_discussion_blocks')
      .upsert({ actor: change.actor }, { onConflict: 'actor', ignoreDuplicates: true })
      .throwOnError()
  }
  return new Response(null, { status: 204 })
}
