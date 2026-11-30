import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { domain } from '@/lib/server/activitypub/protocol'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { remoteHandle, subscribe } from '@/lib/server/activitypub/subscriptions'
import { InvalidActivity } from '@/lib/server/activitypub/transport'

async function reader(req: NextRequest) {
  if (!federationEnabled()) return null
  const me = await whoIs(req)
  return me?.endsWith(':' + domain) ? me.slice(1, -domain.length - 1) : null
}
export async function GET(req: NextRequest) {
  const local = await reader(req)
  if (!local) return new Response(null, { status: 401 })
  const db = createAdminClient()
  const { data } = await db
    .from('activitypub_subscriptions')
    .select('id,handle,state,actor')
    .eq('reader', local)
    .in('state', ['accepted', 'pending', 'requested'])
    .order('handle')
    .throwOnError()
  const posts = await db
    .from('activitypub_remote_posts')
    .select(
      'subscription,activity_id,author,href,body,photos,published,activitypub_subscriptions!inner(reader,state,handle)',
    )
    .eq('activitypub_subscriptions.reader', local)
    .eq('activitypub_subscriptions.state', 'accepted')
    .eq('withdrawn', false)
    .order('published', { ascending: false })
    .limit(100)
    .throwOnError()
  return Response.json(
    {
      following: data,
      posts: (posts.data ?? []).map(({ photos, subscription, ...post }) => ({
        ...post,
        photos: (photos ?? []).map((p: { alt: string }, index: number) => ({
          alt: p.alt,
          src:
            '/api/activitypub/timeline-image?' +
            new URLSearchParams({
              from: subscription,
              post: post.activity_id,
              index: String(index),
            }),
        })),
      })),
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}
export async function POST(req: NextRequest) {
  const local = await reader(req)
  if (!local) return new Response(null, { status: 401 })
  const data = z.object({ handle: remoteHandle }).safeParse(await req.json().catch(() => null))
  if (!data.success) return new Response(null, { status: 400 })
  try {
    return new Response(null, { status: (await subscribe(local, data.data.handle)) ? 202 : 403 })
  } catch (error) {
    return new Response(null, {
      status: error instanceof InvalidActivity || error instanceof z.ZodError ? 400 : 503,
    })
  }
}
export async function DELETE(req: NextRequest) {
  const local = await reader(req)
  if (!local) return new Response(null, { status: 401 })
  const id = z.uuid().safeParse(req.nextUrl.searchParams.get('id'))
  if (!id.success) return new Response(null, { status: 400 })
  await createAdminClient()
    .from('activitypub_subscriptions')
    .update({ state: 'revoked', due_at: new Date().toISOString() })
    .eq('reader', local)
    .eq('id', id.data)
    .in('state', ['accepted', 'pending', 'requested'])
    .throwOnError()
  return new Response(null, { status: 204 })
}
