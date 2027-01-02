import 'server-only'
import { checkPublication } from '../automation'
import { domain } from './protocol'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actorPage, actorUrl, scopeOf } from './actors'
import { username, personaReplyActivity, type PersonaReply } from './protocol'
import { publicPhoto } from './source'
import { pilot, signingKey, type Pilot } from './store'
import { exchange, replyRecipient } from './transport'

interface ReplyJob extends PersonaReply {
  inbox: string
  attempted: boolean
  delivered: boolean
  withdrawn: boolean
  due_at: string
}

export const replyInput = z.object({
  action: z.literal('reply'),
  answer: z.uuid().optional(),
  id: z.uuid(),
  actor: z.string().max(2048),
  object: z.string().max(1600),
  body: z.string().trim().min(1).max(2000),
})

async function lookup(id: string): Promise<ReplyJob | null> {
  const { data } = await createAdminClient()
    .from('activitypub_persona_replies')
    .select('*')
    .eq('id', id)
    .maybeSingle()
    .throwOnError()
  return data
}

async function visible(p: Pilot, event: string, actor: string, object: string) {
  if (!p.enabled) return false
  const { data } = await createAdminClient()
    .from('activitypub_reply_parents')
    .select('object_id')
    .eq('event_id', event)
    .eq('actor', actor)
    .eq('object_id', object)
    .maybeSingle()
    .throwOnError()
  return Boolean(data && (await publicPhoto(p.room_id, event, 0, scopeOf(p))))
}

export async function queueReply(
  p: Pilot,
  event: string,
  input: z.infer<typeof replyInput>,
  publisher = p,
) {
  if (
    /^(ai|agent)\./.test(publisher.username ?? username) &&
    (await checkPublication({
      actor: '@' + (publisher.username ?? username) + ':' + domain,
      service: true,
    }))
  )
    return 403
  if (!(await visible(p, event, input.actor, input.object))) return 404
  function sameThread(row: ReplyJob) {
    return (
      (row.publisher ?? username) === (publisher.username ?? username) &&
      (row.target_actor ?? username) === (p.username ?? username) &&
      row.event_id === event &&
      row.parent_actor === input.actor &&
      row.parent_object === input.object &&
      !row.withdrawn
    )
  }
  if (input.answer) {
    const parent = await lookup(input.answer)
    if (!parent?.delivered || !sameThread(parent)) return 404
  }
  function status(row: ReplyJob) {
    return sameThread(row) &&
      (row.reply_to_answer ?? undefined) === input.answer &&
      row.body === input.body
      ? 202
      : 409
  }
  const existing = await lookup(input.id)
  if (existing) return status(existing)
  const recipient = await replyRecipient(
    input.actor,
    await signingKey(publisher),
    undefined,
    actorUrl(publisher.username ?? username),
  )
  await createAdminClient()
    .from('activitypub_persona_replies')
    .upsert(
      {
        id: input.id,
        publisher: publisher.username ?? username,
        post_page: scopeOf(p) && actorPage(scopeOf(p)!),
        target_actor: p.username ?? username,
        event_id: event,
        parent_actor: input.actor,
        parent_object: input.object,
        ...(input.answer ? { reply_to_answer: input.answer } : {}),
        body: input.body,
        ...recipient,
      },
      { onConflict: 'id', ignoreDuplicates: true },
    )
    .throwOnError()
  const saved = await lookup(input.id)
  if (!saved) throw new Error('Could not queue reply')
  return status(saved)
}

export async function publicReply(p: Pilot, id: string) {
  if (!z.uuid().safeParse(id).success) return null
  const row = await lookup(id)
  const target =
    row && row.target_actor && row.target_actor !== p.username ? await pilot(row.target_actor) : p
  return p.enabled &&
    target &&
    row &&
    (row.publisher ?? username) === (p.username ?? username) &&
    !row.withdrawn &&
    (await visible(target, row.event_id, row.parent_actor, row.parent_object))
    ? row
    : null
}

async function deliverReply(p: Pilot, row: ReplyJob, key: string, enabled: boolean) {
  const update = async (patch: Partial<ReplyJob>) => {
    const { data } = await createAdminClient()
      .from('activitypub_persona_replies')
      .update(patch)
      .eq('id', row.id)
      .eq('due_at', row.due_at)
      .select('id')
      .maybeSingle()
      .throwOnError()
    return Boolean(data)
  }
  if (!enabled || !(await visible(p, row.event_id, row.parent_actor, row.parent_object))) {
    if (row.attempted)
      await exchange(
        row.inbox,
        key,
        personaReplyActivity(row, 'Delete'),
        actorUrl(row.publisher ?? username),
      )
    await update({ withdrawn: true })
    return
  }
  if (!row.delivered) {
    const actor = '@' + (row.publisher ?? username) + ':' + domain
    if (/^@(ai|agent)\./.test(actor) && (await checkPublication({ actor, service: true }))) {
      await update({ due_at: new Date(Date.now() + 60000).toISOString() })
      return
    }
    if (!(await update({ attempted: true }))) return
    await exchange(
      row.inbox,
      key,
      personaReplyActivity(row, 'Create'),
      actorUrl(row.publisher ?? username),
    )
  }
  await update({ delivered: true, due_at: new Date(Date.now() + 10 * 60_000).toISOString() })
}

export async function runReplyWorker() {
  const { data } = await createAdminClient().rpc('activitypub_claim_replies').throwOnError()
  const rows = (data ?? []) as ReplyJob[]
  if (!rows.length) return 0
  const results = await Promise.allSettled(
    rows.map(async (row) => {
      const p = await pilot(row.publisher)
      if (!p) throw Error('Reply signing identity unavailable')
      const target =
        row.target_actor && row.target_actor !== p.username ? await pilot(row.target_actor) : p
      if (!target) throw Error('Missing reply source')
      await deliverReply(target, row, await signingKey(p), p.enabled)
    }),
  )
  if (results.some((r) => r.status === 'rejected'))
    throw new Error('Federated reply delivery pending')
  return rows.length
}
