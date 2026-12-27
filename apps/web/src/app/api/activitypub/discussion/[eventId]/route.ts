import { type NextRequest } from 'next/server'
import { z } from 'zod'
import { discoverActor, actorUrl, scopeOf } from '@/lib/server/activitypub/actors'
import { objectId, domain, username } from '@/lib/server/activitypub/protocol'
import { queueReply, replyInput } from '@/lib/server/activitypub/persona-replies'
import { whoIs } from '@/lib/server/matrix-auth'
import { actorForPost, registerActor } from '@/lib/server/activitypub/store'
import { readPost } from '@/lib/server/activitypub/public-read'
import { publicPhoto } from '@/lib/server/activitypub/source'
import { createAdminClient } from '@/lib/server/supabase-admin'

export async function GET(req: Request, route: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await route.params
  if (!/^\$[\w-]{1,255}$/.test(eventId)) return new Response(null, { status: 404 })
  const params = new URL(req.url).searchParams
  const p = await actorForPost(params.get('room'), params.get('author'))
  if (!p?.enabled) return new Response(null, { status: 404 })
  const db = createAdminClient()
  const profile = params.has('profile')
  // Read counts while Matrix checks visibility. Never expose a snapshot
  // (or fetch a reply profile) until the current post is authorised.
  const [post, { data, error }, boosts] = await Promise.all([
    readPost(p.room_id, eventId, 0, scopeOf(p)),
    db.rpc('activitypub_discussion', { p_event: eventId }),
    profile
      ? null
      : db
          .from('activitypub_boosts')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', eventId)
          .eq('withdrawn', false),
  ])
  if (!post) return new Response(null, { status: 404 })
  if (error || boosts?.error) return new Response(null, { status: 503 })
  if (profile) {
    const item = data?.replies?.find(
      (r: { object_id: string }) => r.object_id === params.get('profile'),
    )
    if (!item) return new Response(null, { status: 404 })
    const { profileDetails } = await import('@/lib/server/activitypub/remote-media')
    return Response.json(await profileDetails(item.actor).catch(() => ({})), {
      headers: { 'Cache-Control': 'no-store' },
    })
  }
  return Response.json(
    {
      ...data,
      quoteAuthor: post.author,
      allowQuotes: post.allowQuotes === true,
      reposts: (data?.reposts ?? 0) + (boosts?.count ?? 0),
      objectUrl: objectId(eventId, actorUrl(p.username ?? username)),
    },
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
  const params = new URL(req.url).searchParams
  const p = await actorForPost(params.get('room'), params.get('author'))
  if (!p?.enabled) return new Response(null, { status: 404 })
  const input = actions.safeParse(await req.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const change = input.data
  const identity = '@' + (p.username ?? username) + ':' + domain
  if (change.action === 'block' && user !== identity && user !== p.discussion_moderator) {
    if (p.kind !== 'Group') return new Response(null, { status: 403 })
    const { data } = await createAdminClient()
      .from('group_directory')
      .select('owner_user_id')
      .eq('room_id', p.room_id)
      .maybeSingle()
      .throwOnError()
    if (data?.owner_user_id !== user) return new Response(null, { status: 403 })
  }
  const { eventId } = await route.params
  if (change.action === 'reply') {
    let publisher = p
    if (p.kind === 'Group') {
      const source = await publicPhoto(p.room_id, eventId, 0, scopeOf(p))
      if (source?.author !== user || !user.endsWith(':' + domain))
        return new Response(null, { status: 403 })
      const account = await discoverActor(user.slice(1, -domain.length - 1))
      const writer = account && (await registerActor(account.actor))
      if (!writer) return new Response(null, { status: 403 })
      publisher = writer
    } else if (user !== identity) return new Response(null, { status: 403 })
    try {
      return new Response(null, { status: await queueReply(p, eventId, change, publisher) })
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
  if (!reply || !(await publicPhoto(p.room_id, eventId, 0, scopeOf(p))))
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
      .upsert(
        { actor: change.actor, local_actor: p.username ?? username },
        { onConflict: 'local_actor,actor', ignoreDuplicates: true },
      )
      .throwOnError()
  }
  return new Response(null, { status: 204 })
}
