import { checkPublication } from '@/lib/server/automation'
import { domain } from '@/lib/server/activitypub/protocol'
import { startOutbound } from '@/lib/server/activitypub/outbound-client'
import { federationTrace } from '@/lib/server/activitypub/timing'
import { after, type NextRequest } from 'next/server'
import {
  profileDetails,
  portrait,
  replyImage,
  imageResponse,
} from '@/lib/server/activitypub/remote-media'
import { z } from 'zod'
import { localMember } from '@/lib/server/activitypub/group-post'
import { readActor } from '@/lib/server/activitypub/public-read'
import { actorUrl } from '@/lib/server/activitypub/actors'
import { context } from '@/lib/server/activitypub/protocol'
import { federationEnabled, registerActor, signingKey } from '@/lib/server/activitypub/store'
import { readAccount } from '@/lib/server/activitypub/subscriptions'
import { exchange, remoteUrl } from '@/lib/server/activitypub/transport'
import { note } from '@/lib/server/activitypub/timeline'
import { deliverRemoteActions, remoteCounts } from '@/lib/server/activitypub/remote-actions'
import { discussion, replyPortrait, replyRecipient } from '@/lib/server/activitypub/remote-thread'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const target = z.object({ subscription: z.uuid(), activity: z.string().min(1).max(2048) })
const mutation = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('comment'),
      reply: z.string().min(1).max(2048).optional(),
      body: z.string().trim().max(2000),
    }),
    z.object({
      kind: z.literal('reply-like'),
      reply: z.string().min(1).max(2048),
      active: z.boolean(),
    }),
    z.object({ kind: z.enum(['like', 'repost']), active: z.boolean() }),
  ])
  .and(target.extend({ request: z.uuid() }))
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
async function reader(req: NextRequest) {
  const me = federationEnabled() && (await whoIs(req))
  return me && localMember(me)
}
async function source(user: string, input: z.infer<typeof target>) {
  const { data } = await createAdminClient()
    .from('activitypub_remote_posts')
    .select('object_id,author,activitypub_subscriptions!inner(reader,state,actor,inbox)')
    .eq('subscription', input.subscription)
    .eq('activity_id', input.activity)
    .eq('withdrawn', false)
    .eq('activitypub_subscriptions.reader', user)
    .eq('activitypub_subscriptions.state', 'accepted')
    .maybeSingle()
    .throwOnError()
  if (!data) return null
  const row = data as unknown as {
    object_id: string
    author: string
    activitypub_subscriptions: { actor: string; inbox: string }
  }
  if (remoteUrl(row.object_id).origin !== remoteUrl(row.author).origin) return null
  return row
}
export async function GET(req: NextRequest) {
  const user = await reader(req)
  if (!user) return json(null, 401)
  const params = req.nextUrl.searchParams
  const input = target.safeParse(Object.fromEntries(params))
  if (!input.success) return json(null, 400)
  const post = await source(user, input.data)
  if (!post) return json(null, 404)
  if (params.has('engagement')) {
    const counts = await remoteCounts(user, [post.object_id])
    return json({ engagement: counts.get(post.object_id) ?? null })
  }
  if (params.has('image')) {
    const src = await replyPortrait(post.object_id, params.get('image')!, true).catch(() => null)
    if (!src) return json(null, 404)
    return replyImage(src)
      .then(imageResponse)
      .catch(() => json(null, 404))
  }
  if (params.has('portrait')) {
    const icon = await replyPortrait(post.object_id, params.get('portrait')!).catch(() => null)
    if (!icon) return json(null, 404)
    return json({ avatar: await portrait(icon).catch(() => null) })
  }
  if (params.has('profile')) {
    const profile = await profileDetails(post.author).catch(() => null)
    return json(profile, profile ? 200 : 502)
  }
  return json(await discussion(post.object_id, user))
}

export async function PUT(req: NextRequest) {
  const timing = federationTrace()
  const started = federationEnabled() ? await startOutbound(req) : undefined
  const user = started ? started.user && localMember(started.user) : await reader(req)
  timing.mark('auth')
  if (!user) return json(null, 401)
  const multipart = req.headers?.get('content-type')?.startsWith('multipart/form-data')
  if (multipart && Number(req.headers.get('content-length')) > 4000000) return json(null, 413)
  const form = multipart ? await req.formData().catch(() => null) : null
  let raw: unknown
  try {
    raw = multipart ? JSON.parse(String(form?.get('payload'))) : await req.json()
  } catch {
    return json(null, 400)
  }
  const files = form?.getAll('photos') ?? []
  const input = mutation.safeParse(raw)
  if (!input.success) return json(null, 400)
  const v = input.data
  if (
    multipart &&
    (v.kind !== 'comment' ||
      !files.length ||
      files.length > 4 ||
      files.some((f) => typeof f === 'string' || !f.size || f.size > 950000))
  )
    return json(null, 400)
  if (
    /^(ai|agent)\./.test(user) &&
    (await checkPublication({ actor: '@' + user + ':' + domain, service: true }))
  )
    return json({ error: 'server_policy' }, 403)
  if (v.kind === 'comment' && !v.body && !files.length) return json(null, 400)
  const active = v.kind === 'comment' || v.active
  const [post, found] = await Promise.all([
    source(user, v),
    active
      ? started
        ? started.actor
          ? { actor: started.actor }
          : null
        : readActor(user, true)
      : null,
  ])
  if (!post) return json(null, 404)
  let replyInbox: string | null = null
  let recipient: string | null = null
  let inbox: string | null = null
  if (active) {
    const p = found && found.actor.kind !== 'Group' && (await registerActor(found.actor))
    if (!p) return json(null, 403)
    const sub = post.activitypub_subscriptions
    try {
      if (v.kind === 'reply-like') {
        const resolved = await replyRecipient(
          post.object_id,
          v.reply,
          await signingKey(p),
          actorUrl(user),
        )
        if (!resolved) return json(null, 409)
        recipient = resolved.author
        inbox = resolved.inbox
      } else {
        if (v.kind === 'comment' && v.reply) {
          const resolved = await replyRecipient(
            post.object_id,
            v.reply,
            await signingKey(p),
            actorUrl(user),
          )
          if (!resolved) return json(null, 409)
          recipient = resolved.author
          replyInbox = resolved.inbox
        }
        // A forwarded post belongs to its original author, not the boosting actor.
        const forwarded = post.author !== sub.actor
        const repost = v.kind === 'repost'
        const key = forwarded || repost ? await signingKey(p) : null
        if (repost) timing.mark('repostLookup')
        // For a forwarded Note the two independent reads go to the same
        // verified origin. Never use cached visibility to authorize a repost.
        const [account, bytes] = await Promise.all([
          forwarded ? readAccount(post.author, key, actorUrl(user)) : null,
          repost ? exchange(post.object_id, key, undefined, actorUrl(user)) : null,
        ])
        inbox = account ? account.inbox : sub.inbox
        if (remoteUrl(inbox).origin !== remoteUrl(post.author).origin) return json(null, 400)
        if (repost) {
          if (!bytes) return json(null, 502)
          const n = note.parse(JSON.parse(bytes.toString()))
          if (
            n.id !== post.object_id ||
            n.attributedTo !== post.author ||
            ![n.to].flat().includes(context + '#Public')
          )
            return json(null, 409)
        }
      }
    } catch {
      return json(null, 502)
    }
  }
  timing.mark('validated')
  const photos: string[] = []
  try {
    for (const file of files) photos.push((await replyImage(file as File)).toString('base64'))
  } catch {
    return json(null, 400)
  }
  const db = createAdminClient()
  const args = {
    p_reader: user,
    p_sub: v.subscription,
    p_activity: v.activity,
    p_request: v.request,
    p_inbox: inbox,
  }
  const job =
    v.kind === 'reply-like'
      ? db.rpc('activitypub_reply_like', {
          ...args,
          p_parent: post.object_id,
          p_reply: v.reply,
          p_author: recipient,
          p_active: active,
        })
      : v.kind === 'comment' && v.reply
        ? db.rpc('activitypub_thread_reply', {
            ...args,
            p_root: post.object_id,
            p_body: v.body,
            p_photos: photos,
            p_reply: v.reply,
            p_author: recipient,
            p_reply_inbox: replyInbox,
          })
        : v.kind === 'comment' && photos.length
          ? db.rpc('activitypub_photo_reply', { ...args, p_body: v.body, p_photos: photos })
          : db.rpc('activitypub_remote_action', {
              ...args,
              p_kind: v.kind,
              p_active: active,
              p_body: v.kind === 'comment' ? v.body : null,
            })
  const { data: id } = await job.throwOnError()
  timing.mark('queued')
  if (!id && active) return json(null, 409)
  if (id) {
    // Start immediately after the durable insert, while the UI counts load.
    const delivery = deliverRemoteActions(id, timing.mark).then(
      (result) => timing.finish(v.kind, result.failed > 0),
      () => timing.finish(v.kind, true),
    )
    after(() => delivery)
  }
  const object = v.kind === 'reply-like' ? v.reply : post.object_id
  const counts = await remoteCounts(user, [object])
  return timing.response(json({ id, engagement: counts.get(object) ?? null }, 202))
}
