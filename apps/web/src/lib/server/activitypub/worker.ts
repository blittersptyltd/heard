import { federatedNote } from './quotes'
import 'server-only'
import { createAdminClient } from '../supabase-admin'
import { changedComment, commentId, publicComment } from './comments'
import { groupAnnounce, localMember } from './group-post'
import { discoverActor, actorPage, actorUrl, scopeOf } from './actors'
import { actor, context, acceptance, digestId, objectId, publication } from './protocol'
import { changedPost, changes, publicPhoto, visibleRoom } from './source'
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
async function deliverPhoto(p: Pilot, f: Follow, id: string, key: string, isComment = false) {
  const db = createAdminClient()
  const receipts = () => db.from('activitypub_receipts')
  const { data: receipt, error } = await receipts()
    .select('revision,member,record_type')
    .eq('follow_id', f.follow_id)
    .eq('event_id', id)
    .maybeSingle()
  if (error) throw error
  const fresh = await pilot(f.local_actor)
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
  const post = fresh.enabled
    ? await publicPhoto(
        p.room_id,
        id,
        Math.max(Date.parse(f.followed_at), Date.parse(fresh.enabled_at)),
        a,
      )
    : null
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
      if (!publisher) throw Error('Herd member signing identity unavailable')
      const update = publication('Update', id, revision, object, local)
      await exchange(
        f.inbox,
        await signingKey(publisher),
        { ...update, actor: object.attributedTo },
        object.attributedTo,
      )
    }
  } else {
    await exchange(
      f.inbox,
      key,
      publication(receipt?.revision ? 'Update' : 'Create', id, revision, object, local),
      local,
    )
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
