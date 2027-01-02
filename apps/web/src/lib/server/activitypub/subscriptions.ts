import 'server-only'
import { mastodonAccount } from '../../mastodon'
import { handlePattern } from '../../fediverse-handle'
import { address, note, publicAudience, sameHost, timelineContent } from './timeline'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actorUrl, discoverActor } from './actors'
import { context, domain, origin } from './protocol'
import { actorAccountType } from '../../account-type'
import { pilot, registerActor, signingKey, type Pilot } from './store'
import {
  authenticate,
  exchange,
  FederationHttpError,
  InvalidActivity,
  remoteUrl,
} from './transport'

export const remoteHandle = z.string().max(255).regex(handlePattern)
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

async function resolveHandle(handle: string, key: string | null, local?: string) {
  const [name, server] = remoteHandle.parse(handle).replace(/^@/, '').split('@') as [string, string]
  const host = server.toLowerCase()
  if (host === domain) throw new InvalidActivity('Use the local profile to follow this account.')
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
  return { actor: remoteUrl(self).href, handle: name + '@' + host, name }
}

export async function readAccount(id: string, key: string | null, local?: string) {
  const actor = remoteUrl(id)
  const doc = z
    .object({
      id: z.literal(actor.href),
      type: z.enum(['Person', 'Service', 'Group', 'Organization', 'Application']),
      inbox: z.string(),
      icon: z
        .object({ url: z.string().max(2048) })
        .nullish()
        .catch(null),
      url: z.string().max(2048).optional().catch(undefined),
      preferredUsername: z.string().max(100).nullish().catch(null),
      name: z.string().nullish().catch(null),
    })
    .parse(JSON.parse((await exchange(actor.href, key, undefined, local)).toString()))
  if (remoteUrl(doc.inbox).origin !== actor.origin) throw new InvalidActivity('Invalid inbox.')
  return doc
}

/** Look up public metadata without disclosing the reader's signing identity.
 * Mastodon may require a signature on actor documents even for public profiles. */
function profileLink(actor: string, href?: string) {
  try {
    if (href && remoteUrl(href).origin === remoteUrl(actor).origin) return href
  } catch {
    /* fall back to the verified actor */
  }
}
export async function publicAuthor(actor: string) {
  const url = remoteUrl(actor)
  const target = mastodonAccount(url)
  if (target) {
    try {
      const raw = await exchange(target.endpoint, null)
      const profile = z
        .object({
          uri: z.literal(actor),
          id: target.id ? z.literal(target.id) : z.string().optional(),
          username: z
            .string()
            .regex(/^[\w.-]{1,100}$/)
            .optional(),
          url: z.string().max(2048).optional().catch(undefined),
          display_name: z.string(),
          bot: z.boolean().optional().catch(undefined),
          group: z.boolean().optional().catch(undefined),
          avatar_static: z.string().max(2048).optional(),
        })
        .parse(JSON.parse(raw.toString()))
      return {
        name: profile.display_name.trim().slice(0, 100) || profile.username || target.username,
        username: profile.username,
        icon: profile.avatar_static,
        nonPerson: profile.group || profile.bot,
        accountType: profile.bot
          ? ('automated' as const)
          : profile.group
            ? ('group' as const)
            : undefined,
        profile: profileLink(actor, profile.url),
      }
    } catch {
      // Fall back to the original ActivityPub actor for non-Mastodon servers.
    }
  }
  const doc = await readAccount(actor, null)
  return {
    name: doc.name?.trim().slice(0, 100) || doc.preferredUsername,
    username: doc.preferredUsername ?? undefined,
    icon: doc.icon?.url,
    nonPerson: doc.type !== 'Person',
    accountType: actorAccountType(doc.type),
    profile: profileLink(actor, doc.url),
  }
}

function currentSubscription(reader: string, actor: string) {
  return subscriptions()
    .select('id,handle,state,actor')
    .eq('reader', reader)
    .eq('actor', actor)
    .in('state', live)
    .maybeSingle()
    .throwOnError()
}

export async function lookupAccount(reader: string, handle: string) {
  const address = await resolveHandle(handle, null)
  // Mastodon servers with authorized fetch expose WebFinger but require a
  // signature for the profile. Save the signed lookup for explicit Follow.
  const profile = await readAccount(address.actor, null).catch((error: unknown) => {
    if (error instanceof FederationHttpError && [401, 403].includes(error.status)) return null
    throw error
  })
  const { data } = await currentSubscription(reader, address.actor)
  return {
    ...address,
    accountType: (profile && actorAccountType(profile.type)) || undefined,
    name: profile?.name?.trim().slice(0, 100) || address.name,
    subscription: data,
  }
}

function followJob(
  s: Pick<Subscription, 'id' | 'actor' | 'handle' | 'state'>,
  deliver?: () => Promise<void>,
) {
  const { id, actor, handle, state } = s
  return { contact: { id, actor, handle, state }, deliver }
}

export async function subscribe(reader: string, handle: string, expectedActor?: string) {
  const account = await discoverActor(reader)
  const identity = account && account.actor.kind !== 'Group' && (await registerActor(account.actor))
  if (!identity) return null
  const key = await signingKey(identity),
    local = actorUrl(reader)
  // Re-resolve the address. A browser can never specify the delivery inbox.
  const remote = await resolveHandle(handle, key, local)
  if (expectedActor && expectedActor !== remote.actor) throw new InvalidActivity('Account changed.')
  const { inbox } = await readAccount(remote.actor, key, local)
  // Reserve the initial attempt for this request. The worker recovers the same
  // Follow ID if delivery fails or the process stops before dispatch.
  const { data, error } = await subscriptions()
    .insert({
      reader,
      actor: remote.actor,
      inbox,
      handle: remote.handle,
      due_at: new Date(Date.now() + 60000).toISOString(),
    })
    .select('*')
    .single()
  if (!error) return followJob(data, () => deliverSubscription(data))
  if (error.code !== '23505') throw error
  const existing = await currentSubscription(reader, remote.actor)
  if (!existing.data) throw error
  return followJob(existing.data)
}

async function deliverSubscription(s: Subscription) {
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
}

export async function runSubscriptions() {
  const { data } = await createAdminClient().rpc('activitypub_claim_subscriptions').throwOnError()
  const results = await Promise.allSettled(
    ((data ?? []) as Subscription[]).map(deliverSubscription),
  )
  if (results.some((r) => r.status === 'rejected')) throw Error('Follow delivery pending retry')
  return results.length
}

const ref = z.union([z.string(), z.object({ id: z.string() }).transform((x) => x.id)])
const activity = z.object({
  id: z.string().max(2048),
  actor: z.string().max(2048),
  type: z.string(),
  object: z.unknown(),
  to: address,
  cc: address,
  published: z.iso.datetime({ offset: true }).optional(),
})
// A withdrawal may affect both the reader's feed and their own discussion.
// Share only a successful verification of these exact bytes within this request.
export function inboxVerifier(req: Request, bytes: Buffer, identity: Pilot, local: string) {
  let verified: { actor: string; inbox: string; key: string } | undefined
  return async (actor: string, reusePublicKey = false, prepare?: () => void) => {
    if (verified?.actor === actor) return verified
    const key = await signingKey(identity)
    const inbox = await authenticate(
      req,
      bytes,
      actor,
      key,
      undefined,
      local,
      reusePublicKey,
      prepare,
    )
    verified = { actor, inbox, key }
    return verified
  }
}

/** Return false for interactions on a local post. Only explicitly followed senders can populate the reader's feed. */
export async function receiveSubscription(
  value: unknown,
  reader: string,
  verify: ReturnType<typeof inboxVerifier>,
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
  // A boost of a local post only exists in its discussion. Route its
  // embedded Undo the same way. An ID-only Undo still needs both paths.
  if (a.type === 'Announce' && obj.data.startsWith(origin + '/ap/')) return false
  if (
    a.type === 'Undo' &&
    typeof a.object === 'object' &&
    a.object &&
    'type' in a.object &&
    (a.object.type !== 'Announce' ||
      ('object' in a.object && ref.safeParse(a.object.object).data?.startsWith(origin + '/ap/')))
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
  // Retain a verified key only for public timeline deliveries. State changes
  // (including Accept, Reject, Undo and Delete) always resolve a fresh key.
  const { key } = await verify(
    a.actor,
    a.type === 'Create' || a.type === 'Update' || a.type === 'Announce',
  )
  const local = actorUrl(reader)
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
  const { href, body, photos } = timelineContent(post)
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
      .rpc(
        post['https://heardme.app/ns/disclosure']
          ? 'heard_remote_disclosed'
          : 'activitypub_remote_event',
        {
          ...(post['https://heardme.app/ns/disclosure'] && {
            p_disclosure: post['https://heardme.app/ns/disclosure'],
          }),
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
        },
      )
      .throwOnError()
  }
  return true
}
