import 'server-only'
import { createAdminClient } from '../supabase-admin'
import { acceptance, digestId, note, objectId, publication } from './protocol'
import { changedPost, changes, publicPhoto, visibleRoom } from './source'
import { pilot, signingKey, type Follow, type Pilot } from './store'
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
async function deliverPhoto(p: Pilot, f: Follow, id: string, key: string) {
  const db = createAdminClient()
  const receipts = () => db.from('activitypub_receipts')
  const { data: receipt, error } = await receipts()
    .select('revision')
    .eq('follow_id', f.follow_id)
    .eq('event_id', id)
    .maybeSingle()
  if (error) throw error
  const fresh = await pilot()
  if (!fresh || fresh.room_id !== p.room_id) throw new Error('Pilot configuration changed')
  const post = fresh.enabled
    ? await publicPhoto(
        p.room_id,
        id,
        Math.max(Date.parse(f.followed_at), Date.parse(fresh.enabled_at)),
      )
    : null
  if (!post && !receipt) return
  if (!post) {
    await exchange(
      f.inbox,
      key,
      publication('Delete', id, '', { id: objectId(id), type: 'Tombstone' }),
    )
    await receipts().delete().eq('follow_id', f.follow_id).eq('event_id', id).throwOnError()
    return
  }
  if (!(await stillFollowing(f))) return
  const object = note(post)
  const revision = digestId(JSON.stringify(object))
  if (receipt?.revision === revision) return
  // Record the attempt before HTTP. If the receiver accepts and our process stops,
  // the next run repeats the same Create ID or retracts it if the photo was removed.
  if (!receipt) await receipts().insert({ follow_id: f.follow_id, event_id: id }).throwOnError()
  await exchange(
    f.inbox,
    key,
    publication(receipt?.revision ? 'Update' : 'Create', id, revision, object),
  )
  await receipts()
    .update({ revision })
    .eq('follow_id', f.follow_id)
    .eq('event_id', id)
    .throwOnError()
}
async function runFollow(p: Pilot, f: Follow, key: string) {
  const db = createAdminClient()
  const active = p.enabled && (await visibleRoom(p.room_id))
  let cursor = f.cursor_token
  let state = f.state
  if (active && state !== 'revoked') {
    if (!(await stillFollowing(f))) return
    if (state === 'pending') {
      await exchange(f.inbox, key, acceptance(f.follow_id, f.actor))
      state = 'accepted'
    }
    const page = await changes(p.room_id, cursor)
    const ids = new Set(page.chunk.map(changedPost).filter((id): id is string => !!id))
    for (const id of ids) await deliverPhoto(p, f, id, key)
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
  const p = await pilot()
  if (!p) return { processed: 0 }
  const { data, error } = await createAdminClient().rpc('activitypub_claim')
  if (error) throw error
  const follows = (data ?? []) as Follow[]
  if (!follows.length) return { processed: 0 }
  const key = await signingKey(p)
  const results = await Promise.allSettled(follows.map((f) => runFollow(p, f, key)))
  if (results.some((r) => r.status === 'rejected'))
    throw new Error('Federation delivery pending retry')
  return { processed: follows.length }
}
