import { visibleRemote } from '@/lib/server/automation'
import { replyCounts } from '@/lib/server/activitypub/reply-counts'
import { profileDetails } from '@/lib/server/activitypub/remote-media'
import { remoteCounts } from '@/lib/server/activitypub/remote-actions'
import { after, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { domain } from '@/lib/server/activitypub/protocol'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { lookupAccount, remoteHandle, subscribe } from '@/lib/server/activitypub/subscriptions'
import { FederationHttpError, InvalidActivity } from '@/lib/server/activitypub/transport'

async function reader(req: NextRequest) {
  if (!federationEnabled()) return null
  const me = await whoIs(req)
  return me?.endsWith(':' + domain) ? me.slice(1, -domain.length - 1) : null
}
export async function GET(req: NextRequest) {
  const local = await reader(req)
  if (!local) return new Response(null, { status: 401 })
  const headers = { 'Cache-Control': 'private, no-store' }
  const params = req.nextUrl.searchParams
  if (params.has('handle')) {
    const handle = remoteHandle.safeParse(params.get('handle'))
    if (!handle.success) return new Response(null, { status: 400 })
    try {
      const account = await lookupAccount(local, handle.data)
      const details = await profileDetails(account.actor).catch(() => null)
      return Response.json(
        {
          ...account,
          ...details,
          accountType: details?.accountType ?? account.accountType,
          name: details?.name || account.name,
        },
        { headers },
      )
    } catch (error) {
      const missing =
        error instanceof InvalidActivity ||
        error instanceof z.ZodError ||
        (error instanceof FederationHttpError && [404, 410].includes(error.status))
      return new Response(null, { status: missing ? 404 : 503, headers })
    }
  }
  const db = createAdminClient()
  if (params.has('id')) {
    const id = z.uuid().safeParse(params.get('id'))
    if (!id.success) return new Response(null, { status: 400 })
    const { data } = await db
      .from('activitypub_subscriptions')
      .select('state,actor')
      .eq('reader', local)
      .eq('id', id.data)
      .maybeSingle()
      .throwOnError()
    if (
      params.has('profile') &&
      data &&
      ['accepted', 'pending', 'requested'].includes(data.state)
    ) {
      return Response.json(await profileDetails(data.actor).catch(() => ({})), { headers })
    }
    return Response.json({ state: data?.state ?? 'closed' }, { headers })
  }
  if (params.has('counts')) {
    const { data } = await db
      .from('activitypub_remote_posts')
      .select('object_id,activitypub_subscriptions!inner(reader,state)')
      .eq('activitypub_subscriptions.reader', local)
      .eq('activitypub_subscriptions.state', 'accepted')
      .eq('withdrawn', false)
      .order('published', { ascending: false })
      .limit(100)
      .throwOnError()
    const totals = await replyCounts(
      data.map((p) => p.object_id),
      params.has('verify'),
    )
    // Older clients expect a map of numeric reply counts.
    const counts = Object.fromEntries(Object.entries(totals).map(([id, t]) => [id, t.comments]))
    return Response.json({ counts, totals }, { headers })
  }
  const { data } = await db
    .from('activitypub_subscriptions')
    .select('id,handle,state,actor')
    .eq('reader', local)
    .in('state', ['accepted', 'pending', 'requested'])
    .order('handle')
    .throwOnError()
  if (params.has('contacts')) return Response.json({ following: data }, { headers })
  const posts = await db
    .from('activitypub_remote_posts')
    .select(
      'subscription,activity_id,object_id,author,href,body,photos,published,disclosure,activitypub_subscriptions!inner(reader,state)',
    )
    .eq('activitypub_subscriptions.reader', local)
    .eq('activitypub_subscriptions.state', 'accepted')
    .eq('withdrawn', false)
    .order('published', { ascending: false })
    .limit(100)
    .throwOnError()
  const visible = await visibleRemote(posts.data)
  const counts = await remoteCounts(
    local,
    visible.map((p) => p.object_id),
  )
  return Response.json(
    {
      following: data,
      posts: visible.map(
        ({
          photos,
          subscription,
          activity_id,
          object_id,
          author,
          href,
          body,
          published,
          disclosure,
        }) => ({
          disclosure,
          activity_id,
          object_id,
          author,
          href,
          body,
          published,
          subscription,
          engagement: counts.get(object_id),
          photos: (photos ?? []).map((p: { alt: string }, index: number) => ({
            alt: p.alt,
            src:
              '/api/activitypub/timeline-image?' +
              new URLSearchParams({
                from: subscription,
                post: activity_id,
                index: String(index),
              }),
          })),
        }),
      ),
    },
    { headers },
  )
}
export async function POST(req: NextRequest) {
  const local = await reader(req)
  if (!local) return new Response(null, { status: 401 })
  const data = z
    .object({ handle: remoteHandle, actor: z.string().max(2048).optional() })
    .safeParse(await req.json().catch(() => null))
  if (!data.success) return new Response(null, { status: 400 })
  try {
    const job = await subscribe(local, data.data.handle, data.data.actor)
    if (!job) return new Response(null, { status: 403 })
    if (job.deliver) after(job.deliver)
    return Response.json(job.contact, { status: job.contact.state === 'accepted' ? 200 : 202 })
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
