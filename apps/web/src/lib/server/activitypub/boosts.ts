import { checkPublication, visibleRemote, visiblePosts } from '../automation'
import { postWarnings } from '@/lib/post-metadata'
import { publicAuthorIdentity } from '../public-profile'
import { createAdminClient } from '../supabase-admin'
import { actorPage, actorUrl, scopeOf } from './actors'
import { context, objectId, domain } from './protocol'
import { publicLinkPreview, publicPhoto, visibleRoom } from './source'
import { federationEnabled, pilot, signingKey } from './store'
import { exchange } from './transport'

export interface Boost {
  id: string
  publisher: string
  target_actor: string
  event_id: string
  created_at: string
  withdrawn: boolean
}
export function announce(b: Boost) {
  const actor = actorUrl(b.publisher)
  return {
    '@context': context,
    id: actor + '/boosts/' + b.id,
    type: 'Announce',
    actor,
    object: objectId(b.event_id, actorUrl(b.target_actor)),
    published: b.created_at,
    to: [context + '#Public'],
    cc: [actor + '/followers'],
  }
}
export async function boostReference(b: Boost) {
  if (b.withdrawn) return null
  const [publisher, target] = await Promise.all([pilot(b.publisher), pilot(b.target_actor)])
  if (
    !publisher?.enabled ||
    !target?.enabled ||
    !(await visibleRoom(publisher.room_id, scopeOf(publisher)))
  )
    return null
  const a = scopeOf(target)!
  const original = await publicPhoto(target.room_id, b.event_id, 0, a, 'discussion')
  return original
    ? {
        targetUrl:
          actorPage(a) + '?post=' + encodeURIComponent(original.originalId ?? original.eventId),
        roomId: publisher.room_id,
        author: original.author,
        targetRoomId: target.room_id,
        sourceHerd: a.kind === 'Group',
        post: original,
      }
    : null
}
// Bound work per request even for a full page. Each reference still needs
// its own current and historical audience checks and latest edit.
async function validateBoosts(rows: Boost[]) {
  const result = []
  for (let i = 0; i < rows.length; i += 4) {
    const batch = rows.slice(i, i + 4)
    const sources = await Promise.all(batch.map(boostReference))
    for (const [index, source] of sources.entries()) {
      if (source) result.push({ row: batch[index]!, source })
    }
  }
  return result
}

export async function publicBoosts(publishers: string[]) {
  if (!federationEnabled() || !publishers.length) return []
  const { data } = await createAdminClient()
    .from('activitypub_boosts')
    .select('*')
    .in('publisher', publishers)
    .eq('withdrawn', false)
    .order('created_at', { ascending: false })
    .limit(50)
    .throwOnError()
  const rows = (data ?? []) as Boost[]
  const [shared, result] = await Promise.all([remoteReposts(publishers), validateBoosts(rows)])
  const allowed = new Map(
    (await visiblePosts(result.map((r) => r.source.post))).map((p) => [p.eventId, p]),
  )
  const identities = new Map(
    [...new Set(result.map(({ source }) => source.author))].map(
      (id) => [id, publicAuthorIdentity(id)] as const,
    ),
  )
  const local = await Promise.all(
    result
      .filter((r) => allowed.has(r.source.post.eventId))
      .map(async ({ row, source }) => ({
        ...(await identities.get(source.author)!),
        id: row.id,
        publisher: row.publisher,
        created: row.created_at,
        href: source.targetUrl,
        author: source.author,
        ...postWarnings(allowed.get(source.post.eventId)!),
        body: source.post.body,
        room: source.roomId,
        preview: publicLinkPreview(source.post.linkPreview),
        photos: source.post.images.map((image) => ({
          src: '/api/public-media?mxc=' + encodeURIComponent(image.url),
          alt: image.description ?? '',
          width: image.w,
          height: image.h,
        })),
      })),
  )
  return [...local, ...shared]
    .sort((a, b) => Date.parse(b.created) - Date.parse(a.created))
    .slice(0, 50)
}

async function remoteReposts(publishers: string[]) {
  const { data } = await createAdminClient()
    .from('activitypub_remote_actions')
    .select(
      'id,publisher,created_at,author,activitypub_remote_posts!inner(body,href,withdrawn,disclosure,object_id,author)',
    )
    .in('publisher', publishers)
    .eq('withdrawn', false)
    .eq('kind', 'repost')
    .eq('activitypub_remote_posts.withdrawn', false)
    .order('created_at', { ascending: false })
    .limit(50)
    .throwOnError()
  const rows = data as unknown as {
    id: string
    publisher: string
    created_at: string
    author: string
    activitypub_remote_posts: {
      body: string
      href: string
      object_id: string
      author: string
      disclosure?: import('../../automation').Origin
    }
  }[]
  const rooms = new Map<string, string>()
  await Promise.all(
    [...new Set(rows.map((r) => r.publisher))].map(async (name) => {
      const p = await pilot(name)
      if (p?.enabled && (await visibleRoom(p.room_id, scopeOf(p)))) rooms.set(name, p.room_id)
    }),
  )
  const allowed = new Map(
    (await visibleRemote(rows.map((r) => r.activitypub_remote_posts))).map((p) => [p.object_id, p]),
  )
  return rows.flatMap((r) => {
    const source = allowed.get(r.activitypub_remote_posts.object_id)
    if (!source) return []
    const room = rooms.get(r.publisher)
    return room
      ? [
          {
            id: r.id,
            publisher: r.publisher,
            created: r.created_at,
            author: r.author,
            room,
            ...postWarnings(source),
            body: r.activitypub_remote_posts.body,
            href: r.activitypub_remote_posts.href,
          },
        ]
      : []
  })
}
export async function deliverBoosts() {
  const db = createAdminClient()
  const { data } = await db.rpc('activitypub_claim_boosts').throwOnError()
  const jobs = data ?? []
  for (const job of jobs) {
    const delivery = () => db.from('activitypub_boost_deliveries')
    const key = { boost_id: job.boost_id, follow_id: job.follow_id, due_at: job.due_at }
    const [{ data: b }, { data: f }] = await Promise.all([
      db.from('activitypub_boosts').select('*').eq('id', job.boost_id).single().throwOnError(),
      db
        .from('activitypub_follows')
        .select('actor,inbox,state')
        .eq('follow_id', job.follow_id)
        .single()
        .throwOnError(),
    ])
    const message = announce(b)
    const visible = !b.withdrawn && Boolean(await boostReference(b))
    if (!visible || (f.state === 'revoked' && !job.attempted)) {
      if (job.attempted) {
        const p = await pilot(b.publisher)
        if (!p) throw Error('Missing signing identity')
        await exchange(
          f.inbox,
          await signingKey(p),
          { ...message, id: message.id + '#undo', type: 'Undo', object: message },
          message.actor,
        )
      }
      await delivery().delete().match(key).throwOnError()
      continue
    }
    if (!job.delivered && f.state === 'accepted') {
      if (
        /^(ai|agent)\./.test(b.publisher) &&
        (await checkPublication({ actor: '@' + b.publisher + ':' + domain, service: true }))
      )
        continue
      const p = await pilot(b.publisher)
      if (!p) throw Error('Missing signing identity')
      const { data: claim } = await delivery()
        .update({ attempted: true })
        .match(key)
        .select('follow_id')
        .maybeSingle()
        .throwOnError()
      if (!claim) continue
      await exchange(f.inbox, await signingKey(p), message, message.actor)
    }
    await delivery()
      .update({ delivered: true, due_at: new Date(Date.now() + 600000).toISOString() })
      .match(key)
      .throwOnError()
  }
  return jobs.length
}
