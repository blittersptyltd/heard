import { receiveQuoteRequest } from './quotes'
import { receiveSubscription } from './subscriptions'
import 'server-only'
import { z } from 'zod'
import { scopeOf, actorUrl } from './actors'
import { username, actor, origin, domain } from './protocol'
import { interaction, saveInteraction } from './interactions'
import { changes, visibleRoom, publicPhoto } from './source'
import { pilot, signingKey } from './store'
import { authenticate, InvalidActivity, readActivity, remoteUrl } from './transport'
import { createAdminClient } from '../supabase-admin'

const follow = z.object({
  type: z.literal('Follow'),
  actor: z.string(),
  id: z.string(),
  object: z.string(),
})
const undo = z.object({
  type: z.literal('Undo'),
  id: z.string(),
  actor: z.string(),
  object: z.union([follow, z.string()]),
})
export function subscription(value: unknown, localActor = actor) {
  const parsed = z.discriminatedUnion('type', [follow, undo]).safeParse(value)
  if (!parsed.success) throw new InvalidActivity('Unsupported activity')
  const activity = parsed.data
  const ref = activity.type === 'Follow' ? activity : activity.object
  if (typeof ref !== 'string' && (ref.actor !== activity.actor || ref.object !== localActor))
    throw new InvalidActivity('Wrong follow actor')
  const followId = typeof ref === 'string' ? ref : ref.id
  // Mastodon activity IDs can include a fragment under the actor's origin.
  const origin = remoteUrl(activity.actor).origin
  for (const id of [activity.id, followId]) {
    if (id.length > 2048 || new URL(id).origin !== origin)
      throw new InvalidActivity('Wrong activity origin')
  }
  return { actorId: activity.actor, followId, isUndo: activity.type === 'Undo' }
}

export async function receive(req: Request, name = username) {
  const p = await pilot(name)
  const local = actorUrl(name)
  if (!p) return new Response(null, { status: 404 })
  const bytes = await readActivity(req)
  const value = JSON.parse(bytes.toString())
  if (value?.type === 'QuoteRequest') return receiveQuoteRequest(req, bytes, value, name, p)
  if (p.username && (await receiveSubscription(req, bytes, value, name, p)))
    return new Response(null, { status: 202 })
  const ambiguousUndo = value?.type === 'Undo' && typeof value.object === 'string'
  if (
    ['Create', 'Update', 'Like', 'Announce', 'Delete'].includes(value?.type) ||
    (value?.type === 'Undo' && ['Like', 'Announce'].includes(value.object?.type))
  ) {
    // A member authors a Herd Note, so peers may address a reaction to the member's inbox.
    const object = value.object
    const target = value.type === 'Create' || value.type === 'Update' ? object?.inReplyTo : object
    const targetId = typeof target === 'string' ? target : target?.id
    let source = p,
      destination = local
    if (typeof targetId === 'string' && targetId.startsWith(origin + '/ap/herd.')) {
      const path = targetId.slice((origin + '/ap/').length)
      const herd = /^(herd\.[a-f0-9]{32})\/posts\//.exec(path)?.[1]
      if (herd && herd !== name) {
        const candidate = await pilot(herd)
        if (!candidate?.enabled || candidate.kind !== 'Group')
          return new Response(null, { status: 202 })
        source = candidate
        destination = actorUrl(herd)
      }
    }
    let change
    try {
      change = interaction(value, destination)
    } catch {
      throw new InvalidActivity('Invalid interaction')
    }
    if (change) {
      await authenticate(req, bytes, change.p_actor, await signingKey(p), undefined, local)
      if (source !== p && change.p_event) {
        const post = await publicPhoto(source.room_id, change.p_event, 0, scopeOf(source))
        if (post?.author !== '@' + name + ':' + domain) return new Response(null, { status: 202 })
      }
      await saveInteraction(change, source)
    }
    return new Response(null, { status: 202 })
  }
  const { actorId, followId, isUndo } = subscription(value, local)
  if (!isUndo && (!p.enabled || !(await visibleRoom(p.room_id, scopeOf(p)))))
    return new Response(null, { status: 404 })
  const inbox = await authenticate(req, bytes, actorId, await signingKey(p), undefined, local)
  if (ambiguousUndo) {
    // Record actor-scoped tombstones even when an ID-only Undo arrives first.
    for (const type of ['Like', 'Announce']) {
      await saveInteraction(
        interaction({ ...value, object: { type, id: followId, actor: actorId } })!,
        p,
      )
    }
  }
  // The backwards page ends at the latest real event. Its start can be a synthetic
  // end-of-time token on Tuwunel and is unsuitable for subsequent forward polling.
  const cursor = isUndo ? '' : (await changes(p.room_id)).end
  if (!isUndo && !cursor) throw new Error('No public room checkpoint')
  const { error } = await createAdminClient().rpc('activitypub_actor_follow', {
    p_local: name,
    p_follow: followId,
    p_actor: actorId,
    p_inbox: inbox,
    p_cursor: cursor,
    p_undo: isUndo,
  })
  if (error) throw error
  return new Response(null, { status: 202 })
}
