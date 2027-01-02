import { visiblePosts, checkPublication } from '../automation'
import { workerEligible, dispatchOutbound } from './outbound-client'
import type { VerifiedPost } from './outbound'
import { readPost } from './public-read'
import { federatedNote } from './quotes'
import 'server-only'
import { createAdminClient } from '../supabase-admin'
import { changedComment, commentId, publicComment } from './comments'
import { groupAnnounce, localMember } from './group-post'
import { discoverActor, actorPage, actorUrl, scopeOf } from './actors'
import { domain, actor, context, acceptance, digestId, objectId, publication } from './protocol'
import { changedPost, changes, visibleRoom } from './source'
import { pilot, registerActor, signingKey, type Follow, type Pilot } from './store'
import { exchange } from './transport'

async function stillFollowing(f: Follow) {
  const { data, error } = await createAdminClient()
    .from('activitypub_follows')
    .select('state')
    .eq('follow_id', f.follow_id)
    .single()
  if (error) throw error
  return data.state !== 'revoked'
}
async function deliverPhoto(
  p: Pilot,
  f: Follow,
  id: string,
  key: string,
  isComment = false,
  mark?: (stage: string) => void,
  snapshot?: VerifiedPost,
) {
  const db = createAdminClient()
  const receipts = () => db.from('activitypub_receipts')
  const [{ data: receipt, error }, fresh] = await Promise.all([
    receipts()
      .select('revision,member,record_type')
      .eq('follow_id', f.follow_id)
      .eq('event_id', id)
      .maybeSingle(),
    pilot(f.local_actor),
  ])
  if (error) throw error
  const a = scopeOf(p)
  const local = a ? actorUrl(a.username) : actor
  if (!fresh || fresh.room_id !== p.room_id) throw new Error('Pilot configuration changed')
  if (a && (isComment || receipt?.record_type === 'comment')) {
    const comment = fresh.enabled && (await publicComment(a, id, Date.parse(f.followed_at)))
    if (!comment && !receipt) return
    if (comment && !(await stillFollowing(f))) return
    const publicationType = comment ? (receipt?.revision ? 'Update' : 'Create') : 'Delete'
    const object = comment ? comment.object : { id: commentId(a, id), type: 'Tombstone' }
    const member = comment ? comment.member : receipt?.member
    if (!member) throw Error('Comment author unavailable')
    if (
      comment &&
      /^(ai|agent)\./.test(member) &&
      (await checkPublication({ actor: '@' + member + ':' + domain, service: true }))
    )
      throw Error('Service delivery paused')
    const publisher = comment ? await registerActor(comment.writer) : await pilot(member)
    if (!publisher) throw Error('Comment signing identity unavailable')
    const revision = digestId(JSON.stringify(object))
    if (receipt?.revision === revision) return
    if (!receipt)
      await receipts()
        .insert({ follow_id: f.follow_id, event_id: id, member, record_type: 'comment' })
        .throwOnError()
    const author = actorUrl(member)
    await exchange(
      f.inbox,
      await signingKey(publisher),
      {
        '@context': context,
        id:
          object.id +
          '#' +
          publicationType.toLowerCase() +
          (publicationType === 'Update' ? '-' + revision : ''),
        type: publicationType,
        actor: author,
        to: [context + '#Public'],
        cc: [local + '/followers'],
        object,
      },
      author,
    )
    const action = comment ? receipts().update({ revision }) : receipts().delete()
    await action.eq('follow_id', f.follow_id).eq('event_id', id).throwOnError()
    return
  }
  const since = Math.max(Date.parse(f.followed_at), Date.parse(fresh.enabled_at))
  const reuse =
    workerEligible(a) &&
    snapshot?.eventId === id &&
    snapshot.author === '@' + a.username + ':' + domain &&
    snapshot.matrixTs !== undefined &&
    snapshot.matrixTs >= since
  const candidate = fresh.enabled
    ? reuse
      ? snapshot
      : await readPost(p.room_id, id, since, a)
    : null
  const post = candidate ? (await visiblePosts([candidate]))[0] : undefined
  if (
    post &&
    /^@(ai|agent)\./.test(post.author) &&
    (await checkPublication({ actor: post.author, service: true }))
  )
    throw Error('Service delivery paused')
  if (!post && !receipt) return
  if (!post) {
    if (a?.kind === 'Group') {
      const original = groupAnnounce(a, id)
      await exchange(
        f.inbox,
        key,
        { ...original, id: original.id + '-undo', type: 'Undo', object: original },
        local,
      )
      if (receipt?.member) {
        const member = await pilot(receipt.member)
        if (member) {
          const deletion = publication(
            'Delete',
            id,
            '',
            { id: objectId(id, local), type: 'Tombstone' },
            local,
          )
          await exchange(
            f.inbox,
            await signingKey(member),
            { ...deletion, actor: actorUrl(receipt.member) },
            actorUrl(receipt.member),
          )
        }
      }
    } else {
      await exchange(
        f.inbox,
        key,
        publication('Delete', id, '', { id: objectId(id, local), type: 'Tombstone' }, local),
        local,
      )
    }
    await receipts().delete().eq('follow_id', f.follow_id).eq('event_id', id).throwOnError()
    return
  }
  if (!(await stillFollowing(f))) return
  const member = a?.kind === 'Group' ? localMember(post.author) : null
  const object = await federatedNote(
    post,
    local,
    a && actorPage(a),
    member ? actorUrl(member) : local,
  )
  const revision = digestId(JSON.stringify(object))
  if (receipt?.revision === revision) return
  // The original can withdraw a quote between edits to the quoting post.
  if (post.quote && receipt?.revision) object.updated = new Date().toISOString()
  // Record the attempt before HTTP. If the receiver accepts and our process stops,
  // the next run repeats the same Create ID or retracts it if the photo was removed.
  if (!receipt)
    await receipts()
      .insert({ follow_id: f.follow_id, event_id: id, ...(member && { member }) })
      .throwOnError()
  if (a?.kind === 'Group' && member) {
    if (!receipt?.revision) {
      await exchange(f.inbox, key, groupAnnounce(a, id, object.published), local)
    } else {
      const found = await discoverActor(member)
      const publisher = found && (await registerActor(found.actor))
      if (!publisher) throw Error('Community member signing identity unavailable')
      const update = publication('Update', id, revision, object, local)
      await exchange(
        f.inbox,
        await signingKey(publisher),
        { ...update, actor: object.attributedTo },
        object.attributedTo,
      )
    }
  } else {
    mark?.('send')
    const message = publication(
      receipt?.revision ? 'Update' : 'Create',
      id,
      revision,
      object,
      local,
    )
    const sent = workerEligible(a)
      ? await dispatchOutbound(a, f.inbox, key, message, { snapshot: post, since })
      : undefined
    if (sent === 'denied') throw Error('Changed publication')
    if (!sent) {
      // Never send a reused snapshot without the final worker check.
      if (reuse) throw Error('Publication needs fresh verification')
      await exchange(f.inbox, key, message, local)
    }
    mark?.('accepted')
  }
  await receipts()
    .update({ revision })
    .eq('follow_id', f.follow_id)
    .eq('event_id', id)
    .throwOnError()
}
async function runFollow(p: Pilot, f: Follow, key: string) {
  const db = createAdminClient()
  const a = scopeOf(p)
  const local = a ? actorUrl(a.username) : actor
  const active = p.enabled && (await visibleRoom(p.room_id, a))
  let cursor = f.cursor_token
  let state = f.state
  if (active && state !== 'revoked') {
    if (!(await stillFollowing(f))) return
    if (state === 'pending') {
      await exchange(f.inbox, key, acceptance(f.follow_id, f.actor, local), local)
      state = 'accepted'
    }
    const page = await changes(p.room_id, cursor)
    const ids = new Set(page.chunk.map((e) => changedPost(e, a)).filter((id): id is string => !!id))
    for (const id of ids) await deliverPhoto(p, f, id, key)
    if (a)
      for (const id of new Set(page.chunk.map(changedComment)))
        if (id) await deliverPhoto(p, f, id, key, true)
    if (page.end) cursor = page.end
  }
  // A receiver may still hold earlier photos after an unfollow. Recheck recorded
  // deliveries for withdrawals, including redactions of an edit rather than its original.
  const receipts = db.from('activitypub_receipts')
  const { data: due } = await receipts
    .select('event_id')
    .eq('follow_id', f.follow_id)
    .lte('check_at', new Date().toISOString())
    .order('check_at')
    .limit(2)
    .throwOnError()
  for (const row of due ?? []) {
    await deliverPhoto(p, f, row.event_id, key)
    await db
      .from('activitypub_receipts')
      .update({ check_at: new Date(Date.now() + 600000).toISOString() })
      .eq('follow_id', f.follow_id)
      .eq('event_id', row.event_id)
      .throwOnError()
  }
  await db
    .from('activitypub_follows')
    .update({ state, cursor_token: cursor, due_at: new Date(Date.now() + 1000).toISOString() })
    .eq('follow_id', f.follow_id)
    .eq('due_at', f.due_at)
    .eq('state', f.state)
    .throwOnError()
}
// Keep a slow follower from blocking every recipient behind its batch.
// A false result means a lease collision. Failed writes stay with cron.
export async function deliverToFollowers(
  ids: string[],
  deliver: (id: string) => Promise<boolean>,
  deadline: number,
) {
  const busy: string[] = []
  let next = 0
  async function lane() {
    while (next < ids.length && Date.now() < deadline) {
      const id = ids[next++]!
      try {
        if (!(await deliver(id))) busy.push(id)
      } catch {
        console.warn('Federation post deferred to scheduled delivery')
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(ids.length, 4) }, lane))
  return busy
}

// Share the cron worker's per-follow lease and receipts. Never advance its
// Matrix cursor here: it must still see intervening events and retry failures.
export async function deliverPublishedPost(
  name: string,
  room: string,
  eventId: string,
  mark?: (stage: string) => void,
  snapshot?: VerifiedPost,
) {
  const db = createAdminClient()
  const follows = () => db.from('activitypub_follows')
  // The caller already verified the post. These two reads are independent.
  // Neither can grant a lease or start delivery until the other succeeds.
  const [p, { data }] = await Promise.all([
    pilot(name),
    follows()
      .select('follow_id')
      .eq('local_actor', name)
      .eq('state', 'accepted')
      .order('due_at')
      .limit(100)
      .throwOnError(),
  ])
  if (
    !p?.enabled ||
    p.username !== name ||
    p.room_id !== room ||
    p.kind === 'Group' ||
    !data?.length
  )
    return
  mark?.('followers')
  const key = await signingKey(p)
  const deadline = Date.now() + 60_000
  const deliver = async (id: string) => {
    const now = Date.now()
    const { data: follow } = await follows()
      .update({ due_at: new Date(now + 180_000).toISOString() })
      .eq('local_actor', name)
      .eq('follow_id', id)
      .eq('state', 'accepted')
      .lte('due_at', new Date(now).toISOString())
      .select()
      .maybeSingle()
      .throwOnError()
    if (!follow) return false
    try {
      await deliverPhoto(p, follow, eventId, key, false, mark, snapshot)
      return true
    } finally {
      await follows()
        .update({ due_at: new Date().toISOString() })
        .eq('follow_id', id)
        .eq('state', 'accepted')
        .eq('due_at', follow.due_at)
        .throwOnError()
    }
  }
  // Bound concurrent inbox requests. Retry brief collisions with cron or
  // another publish, leaving any remaining work to the scheduled sweep.
  let pending = data.map((row) => String(row.follow_id))
  for (let pass = 0; pass < 3 && pending.length && Date.now() < deadline; pass++) {
    if (pass) await new Promise((resolve) => setTimeout(resolve, pass * 1500))
    pending = await deliverToFollowers(pending, deliver, deadline)
  }
}

export async function runWorker() {
  const { data, error } = await createAdminClient().rpc('activitypub_claim')
  if (error) throw error
  const follows = (data ?? []) as Follow[]
  if (!follows.length) return { processed: 0 }
  const results = await Promise.allSettled(
    follows.map(async (f) => {
      const p = await pilot(f.local_actor)
      if (p) await runFollow(p, f, await signingKey(p))
    }),
  )
  if (results.some((r) => r.status === 'rejected'))
    throw new Error('Federation delivery pending retry')
  return { processed: follows.length }
}
