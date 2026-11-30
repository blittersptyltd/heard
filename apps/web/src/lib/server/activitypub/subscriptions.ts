import 'server-only'
import { load } from 'cheerio'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actorUrl, discoverActor } from './actors'
import { context, domain, origin } from './protocol'
import { pilot, registerActor, signingKey, type Pilot } from './store'
import { authenticate, exchange, InvalidActivity, remoteUrl } from './transport'

export const remoteHandle = z
  .string()
  .max(255)
  .regex(/^@?[a-z0-9_.-]+@[a-z0-9.-]+$/i)
interface Subscription {
  id: string
  reader: string
  actor: string
  inbox: string
  handle: string
  state: string
  due_at: string | null
}
const live = ['accepted', 'requested', 'pending']
function subscriptions() {
  return createAdminClient().from('activitypub_subscriptions')
}
function follow(s: Subscription) {
  const actor = actorUrl(s.reader)
  return { id: actor + '/follows/' + s.id, type: 'Follow', actor, object: s.actor }
}

export async function subscribe(reader: string, handle: string) {
  const [name, host] = remoteHandle.parse(handle).replace(/^@/, '').split('@') as [string, string]
  if (host.toLowerCase() === domain)
    throw new InvalidActivity('Use the local profile to follow this account.')
  const account = await discoverActor(reader)
  const identity = account && account.actor.kind !== 'Group' && (await registerActor(account.actor))
  if (!identity) return false
  const key = await signingKey(identity),
    local = actorUrl(reader)
  const acct = 'acct:' + name + '@' + host
  const finger = z
    .object({
      subject: z.string(),
      links: z.array(
        z.object({ rel: z.string(), type: z.string().optional(), href: z.string().optional() }),
      ),
    })
    .parse(
      JSON.parse(
        (
          await exchange(
            'https://' + host + '/.well-known/webfinger?' + new URLSearchParams({ resource: acct }),
            key,
            undefined,
            local,
          )
        ).toString(),
      ),
    )
  const self = finger.links.find(
    (l) => l.rel === 'self' && l.type?.includes('activity') && l.href,
  )?.href
  if (finger.subject.toLowerCase() !== acct.toLowerCase() || !self)
    throw new InvalidActivity('Unknown account.')
  const actor = remoteUrl(self)
  const doc = z
    .object({
      id: z.literal(actor.href),
      type: z.enum(['Person', 'Service', 'Group', 'Organization', 'Application']),
      inbox: z.string(),
    })
    .parse(JSON.parse((await exchange(actor.href, key, undefined, local)).toString()))
  if (remoteUrl(doc.inbox).origin !== actor.origin) throw new InvalidActivity('Invalid inbox.')
  const { error } = await subscriptions().insert({
    reader,
    actor: self,
    inbox: doc.inbox,
    handle: name + '@' + host,
    due_at: new Date().toISOString(),
  })
  if (error && error.code !== '23505') throw error
  return true
}

export async function runSubscriptions() {
  const { data } = await createAdminClient().rpc('activitypub_claim_subscriptions').throwOnError()
  const results = await Promise.allSettled(
    ((data ?? []) as Subscription[]).map(async (s) => {
      const identity = await pilot(s.reader)
      if (!identity) throw Error('Missing local actor')
      const object = follow(s)
      const withdrawing = s.state === 'revoked' || !identity.enabled
      const payload = withdrawing
        ? { id: object.id + '#undo', type: 'Undo', actor: object.actor, object }
        : object
      await exchange(
        s.inbox,
        await signingKey(identity),
        { '@context': context, ...payload },
        object.actor,
      )
      await subscriptions()
        .update({ state: withdrawing ? 'closed' : 'requested', due_at: null })
        .eq('id', s.id)
        .eq('state', s.state)
        .eq('due_at', s.due_at)
        .throwOnError()
    }),
  )
  if (results.some((r) => r.status === 'rejected')) throw Error('Follow delivery pending retry')
  return results.length
}

const ref = z.union([z.string(), z.object({ id: z.string() }).transform((x) => x.id)])
const address = z.union([z.string(), z.array(z.string())]).optional()
const activity = z.object({
  id: z.string().max(2048),
  actor: z.string().max(2048),
  type: z.string(),
  object: z.unknown(),
  to: address,
  cc: address,
  published: z.iso.datetime({ offset: true }).optional(),
})
const publicAudience = (v: { to?: string | string[]; cc?: string | string[] }) =>
  [v.to, v.cc].flat().includes(context + '#Public')
const note = z.object({
  id: z.string().max(2048),
  type: z.literal('Note'),
  attachment: z.array(z.unknown()).optional(),
  attributedTo: z.string(),
  inReplyTo: z.unknown().optional(),
  url: z.string().optional(),
  content: z.string().max(50000),
  to: address,
  cc: address,
  sensitive: z.boolean().optional(),
  summary: z.string().nullish(),
  published: z.iso.datetime({ offset: true }),
  updated: z.iso.datetime({ offset: true }).optional(),
})
const sameHost = (id: string, base: string) => remoteUrl(id).origin === remoteUrl(base).origin
const publicText = (html: string) => {
  const $ = load(html, {}, false)
  $('script,style,template').remove()
  $('br').replaceWith('\n')
  return $.root().text().trim().slice(0, 5000)
}

/** Return false for interactions on a local post. Only explicitly followed senders can populate the reader's feed. */
export async function receiveSubscription(
  req: Request,
  bytes: Buffer,
  value: unknown,
  reader: string,
  identity: Pilot,
) {
  const parsed = activity.safeParse(value)
  if (
    !parsed.success ||
    !['Accept', 'Reject', 'Create', 'Update', 'Delete', 'Announce', 'Undo'].includes(
      parsed.data.type,
    )
  )
    return false
  const a = parsed.data
  if (typeof a.object === 'object' && a.object && 'inReplyTo' in a.object && a.object.inReplyTo)
    return false
  const obj = ref.safeParse(a.object)
  if (!obj.success) return false
  if (a.type === 'Announce' && obj.data.startsWith(origin + '/ap/')) return false
  if (
    a.type === 'Undo' &&
    typeof a.object === 'object' &&
    a.object &&
    'type' in a.object &&
    a.object.type !== 'Announce'
  )
    return false
  const { data: s } = await subscriptions()
    .select('*')
    .eq('reader', reader)
    .eq('actor', a.actor)
    .in('state', live)
    .maybeSingle()
    .throwOnError()
  // A Herd announces its members' Notes. An edit or withdrawal can arrive signed by
  // the original member even when this reader follows only the Herd.
  const copies: { subscription: string; activity_id: string }[] =
    (a.type === 'Update' || a.type === 'Delete') && !obj.data.startsWith(origin + '/')
      ? ((
          await createAdminClient()
            .from('activitypub_remote_posts')
            .select('subscription,activity_id,activitypub_subscriptions!inner(reader,state)')
            .eq('object_id', obj.data)
            .eq('author', a.actor)
            .eq('withdrawn', false)
            .eq('activitypub_subscriptions.reader', reader)
            .eq('activitypub_subscriptions.state', 'accepted')
            .throwOnError()
        ).data ?? [])
      : []
  if (!s && !copies.length) return false
  const key = await signingKey(identity),
    local = actorUrl(reader)
  await authenticate(req, bytes, a.actor, key, undefined, local)
  if (a.type === 'Accept' || a.type === 'Reject') {
    if (!s || obj.data !== follow(s).id) return false
    await subscriptions()
      .update({ state: a.type === 'Accept' ? 'accepted' : 'closed', due_at: null })
      .eq('id', s.id)
      .in('state', live)
      .throwOnError()
    return true
  }
  if (a.type === 'Undo' || a.type === 'Delete') {
    if (!sameHost(obj.data.split('#')[0]!, a.actor)) return false
    const withdrawals = [
      ...(a.type === 'Delete' ? copies : []),
      ...(s ? [{ subscription: s.id, activity_id: obj.data }] : []),
    ]
    for (const copy of withdrawals)
      await createAdminClient()
        .rpc('activitypub_remote_event', {
          p_sub: copy.subscription,
          p_activity: copy.activity_id,
          p_object: obj.data,
          p_author: a.actor,
          p_href: null,
          p_body: null,
          p_published: new Date(0).toISOString(),
          p_changed: new Date().toISOString(),
          p_withdrawn: true,
        })
        .throwOnError()
    // A Delete or ID-only Undo can also retract a reply or boost on one of our own posts.
    return false
  }
  if (s && s.state !== 'accepted' && !copies.length) throw Error('Awaiting Follow acceptance')
  const boosted = a.type === 'Announce'
  if (boosted && (!publicAudience(a) || !sameHost(a.id.split('#')[0]!, a.actor))) return false
  const raw = boosted
    ? JSON.parse((await exchange(obj.data, key, undefined, local)).toString())
    : a.object
  const n = note.safeParse(raw)
  if (
    !n.success ||
    n.data.inReplyTo ||
    n.data.id !== obj.data ||
    !sameHost(n.data.attributedTo, n.data.id) ||
    (!boosted && n.data.attributedTo !== a.actor)
  )
    return false
  const post = n.data
  const publicPost = publicAudience(post)
  if (!publicPost && a.type !== 'Update') return false
  const href = post.url && sameHost(post.url.split('#')[0]!, post.id) ? post.url : post.id
  const body =
    post.sensitive || post.summary ? post.summary || 'Sensitive content' : publicText(post.content)
  const photos =
    publicPost && !post.sensitive && !post.summary
      ? (post.attachment ?? []).slice(0, 4).flatMap((item) => {
          const image = z
            .object({
              type: z.enum(['Image', 'Document']),
              mediaType: z.enum([
                'image/jpeg',
                'image/webp',
                'image/png',
                'image/gif',
                'image/avif',
              ]),
              url: z.string().url().max(2048),
              name: z.string().max(2000).nullish(),
            })
            .safeParse(item)
          if (!image.success || !image.data.url.startsWith('https://')) return []
          return [{ url: image.data.url, alt: image.data.name ?? '' }]
        })
      : []
  const deliveries = [
    ...copies,
    ...(s?.state === 'accepted'
      ? [{ subscription: s.id, activity_id: boosted ? a.id : post.id }]
      : []),
  ]
  const seen = new Set<string>()
  for (const copy of deliveries) {
    const key = copy.subscription + ':' + copy.activity_id
    if (seen.has(key)) continue
    seen.add(key)
    await createAdminClient()
      .rpc('activitypub_remote_event', {
        p_sub: copy.subscription,
        p_activity: copy.activity_id,
        p_object: post.id,
        p_author: post.attributedTo,
        p_href: publicPost ? href : null,
        p_body: publicPost ? body : null,
        p_photos: photos,
        p_published: boosted ? (a.published ?? post.published) : post.published,
        p_changed: post.updated ?? post.published,
        p_withdrawn: !publicPost,
      })
      .throwOnError()
  }
  return true
}
