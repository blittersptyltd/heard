import { publicComment } from './comments'
import { publicReply } from './persona-replies'
import { receiveQuoteRequest } from './quotes'
import { inboxVerifier, receiveSubscription } from './subscriptions'
import 'server-only'
import { z } from 'zod'
import { scopeOf, actorUrl } from './actors'
import { username, actor, origin, domain } from './protocol'
import { interaction, saveInteraction, writeInteraction } from './interactions'
import { checkPilot } from './pilot-check'
import { preparePublicSession } from '../public-profile'
import { changes, visibleRoom } from './source'
import { pilot } from './store'
import { InvalidActivity, readActivity, remoteUrl } from './transport'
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

// Resolve only previously visible parents. Do not fetch arbitrary URLs supplied
// in an inbox delivery, or allow a peer to choose a local room or root event.
export async function resolveParent(target: string, name: string) {
  const prefix = origin + '/ap/'
  if (target.startsWith(prefix)) {
    const parts = target.slice(prefix.length).split('/')
    const [owner, kind, id] = parts
    if (parts.length !== 3 || !owner || !id || (owner !== name && kind !== 'comments')) return
    const p = await pilot(owner)
    if (!p?.enabled) return
    if (kind === 'comments') {
      const room = scopeOf(p)
      const comment = room && (await publicComment(room, id.replace(/^%24/, '$')))
      if (comment && (owner === name || comment.member === name))
        return { source: p, root: comment.root, parent: comment.object.id }
    }
    if (kind === 'replies' && owner === name) {
      const answer = await publicReply(p, id)
      if (!answer) return
      const source = answer.target_actor ? await pilot(answer.target_actor) : p
      if (source?.enabled) return { source, root: answer.event_id, parent: target }
    }
    return
  }
  const db = createAdminClient()
  const { data } = await db
    .from('activitypub_reply_parents')
    .select('event_id')
    .eq('object_id', target)
    .maybeSingle()
    .throwOnError()
  if (!data) return
  const { data: link } = await db
    .from('activitypub_event_actors')
    .select('local_actor')
    .eq('event_id', data.event_id)
    .maybeSingle()
    .throwOnError()
  const owner = link?.local_actor ?? username
  if (owner !== name) return
  const source = await pilot(owner)
  if (source?.enabled) return { source, root: data.event_id as string, parent: target }
}

export async function receive(req: Request, name = username) {
  const start = performance.now()
  const p = await pilot(name)
  const local = actorUrl(name)
  if (!p) return new Response(null, { status: 404 })
  const bytes = await readActivity(req)
  const value = JSON.parse(bytes.toString())
  // A server can fan out actor tombstones to unrelated inboxes. They have
  // no post/reply target, and the actor's key may already be gone. This path
  // is a no-op: never change a follow or remove content on an unsigned notice.
  if (
    value?.type === 'Delete' &&
    typeof value.actor === 'string' &&
    (typeof value.object === 'string' ? value.object : value.object?.id) === value.actor
  ) {
    remoteUrl(value.actor)
    return new Response(null, { status: 202 })
  }
  if (value?.type === 'QuoteRequest') return receiveQuoteRequest(req, bytes, value, name, p)
  const verify = inboxVerifier(req, bytes, p, local)
  if (p.username && (await receiveSubscription(value, name, verify)))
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
    if (
      !change &&
      ['Create', 'Update'].includes(value.type) &&
      typeof targetId === 'string' &&
      targetId.length <= 2048 &&
      typeof value.actor === 'string' &&
      value.object?.type === 'Note'
    ) {
      await verify(value.actor, true)
      const parent = await resolveParent(targetId, name)
      if (parent) {
        const nested = interaction(value, local, { parent: targetId, root: parent.root })
        if (nested) await saveInteraction({ ...nested, p_parent: parent.parent }, parent.source)
      }
      return new Response(null, { status: 202 })
    }
    if (change) {
      const verifyStart = performance.now()
      const checked =
        source === p ? await checkPilot(req, bytes, p, change.p_actor, change.p_event) : undefined
      if (checked !== undefined) {
        if (checked) await writeInteraction(change, p)
        console.info('Federation pilot delivery', {
          kind: change.p_kind,
          withdrawn: change.p_withdrawn,
          visible: checked,
          totalMs: Math.round(performance.now() - start),
        })
        return new Response(null, { status: 202 })
      }
      await verify(
        change.p_actor,
        true,
        change.p_event && source.enabled ? preparePublicSession : undefined,
      )
      const verified = performance.now()
      const saved = await saveInteraction(
        change,
        source,
        source !== p ? '@' + name + ':' + domain : undefined,
      )
      const end = performance.now()
      // Only fixed labels and durations. No actor, post, headers or payload.
      if (saved && end - start >= 500) {
        console.info('Slow Fediverse interaction', {
          kind: change.p_kind,
          withdrawn: change.p_withdrawn,
          prepareMs: Math.round(verifyStart - start),
          verifyMs: Math.round(verified - verifyStart),
          visibilityMs: Math.round(saved.writeStart - verified),
          writeMs: Math.round(end - saved.writeStart),
        })
      }
    }
    return new Response(null, { status: 202 })
  }
  const { actorId, followId, isUndo } = subscription(value, local)
  if (!isUndo && (!p.enabled || !(await visibleRoom(p.room_id, scopeOf(p)))))
    return new Response(null, { status: 404 })
  const { inbox } = await verify(actorId)
  if (ambiguousUndo) {
    // Record actor-scoped tombstones even when an ID-only Undo arrives first.
    await Promise.all(
      ['Like', 'Announce'].map((type) =>
        saveInteraction(
          interaction({ ...value, object: { type, id: followId, actor: actorId } })!,
          p,
        ),
      ),
    )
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
