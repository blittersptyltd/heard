import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { discoverActor, scopeOf } from '@/lib/server/activitypub/actors'
import { domain } from '@/lib/server/activitypub/protocol'
import { publicPhoto } from '@/lib/server/activitypub/source'
import { pilot, registerActor } from '@/lib/server/activitypub/store'
import { publicBoosts } from '@/lib/server/activitypub/boosts'

const name = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
const event = z.string().regex(/^\$[\w-]{1,255}$/)
const headers = { 'Cache-Control': 'private, no-store' }
export async function GET(req: NextRequest) {
  const by = req.nextUrl.searchParams.getAll('by')
  if (by.length) {
    if (!z.array(name).max(100).safeParse(by).success) return new Response(null, { status: 400 })
    const boosts = await publicBoosts(by)
    return Response.json(
      boosts.map(({ row, source, identity }) => ({
        ...identity,
        id: row.id,
        publisher: row.publisher,
        created: row.created_at,
        href: source.targetUrl,
        author: source.author,
        body: source.post.body,
        room: source.roomId,
      })),
      { headers },
    )
  }
  const me = await whoIs(req)
  if (!me) return new Response(null, { status: 401 })
  const id = event.safeParse(req.nextUrl.searchParams.get('event'))
  if (!id.success) return new Response(null, { status: 400 })
  const { data } = await createAdminClient()
    .from('activitypub_boosts')
    .select('id')
    .eq('event_id', id.data)
    .eq('publisher', me.slice(1, -domain.length - 1))
    .eq('withdrawn', false)
    .maybeSingle()
    .throwOnError()
  return Response.json({ active: !!data }, { headers })
}

export async function PUT(req: NextRequest) {
  const me = await whoIs(req)
  if (!me || !me.endsWith(':' + domain)) return new Response(null, { status: 401 })
  const input = z
    .object({ event, target: name, active: z.boolean() })
    .safeParse(await req.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const publisher = me.slice(1, -domain.length - 1)
  const { active, target, event: id } = input.data
  if (active) {
    const source = await pilot(target)
    if (!source?.enabled || !(await publicPhoto(source.room_id, id, 0, scopeOf(source))))
      return new Response(null, { status: 404 })
    const found = await discoverActor(publisher)
    if (!found || found.actor.kind === 'Group' || !(await registerActor(found.actor)))
      return new Response(null, { status: 403 })
  }
  const { error } = await createAdminClient().rpc('activitypub_set_boost', {
    p_publisher: publisher,
    p_target: target,
    p_event: id,
    p_active: active,
  })
  return new Response(null, { status: error ? 503 : 204 })
}
