import 'server-only'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { personaReplyActivity, type PersonaReply } from './protocol'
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
  return Boolean(data && (await publicPhoto(p.room_id, event, Date.parse(p.enabled_at))))
}

export async function queueReply(p: Pilot, event: string, input: z.infer<typeof replyInput>) {
  if (!(await visible(p, event, input.actor, input.object))) return 404
  function status(row: ReplyJob) {
    return row.event_id === event &&
      row.parent_actor === input.actor &&
      row.parent_object === input.object &&
      row.body === input.body &&
      !row.withdrawn
      ? 202
      : 409
  }
  const existing = await lookup(input.id)
  if (existing) return status(existing)
  const recipient = await replyRecipient(input.actor, await signingKey(p))
  await createAdminClient()
    .from('activitypub_persona_replies')
    .upsert(
      {
        id: input.id,
        event_id: event,
        parent_actor: input.actor,
        parent_object: input.object,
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
  return row &&
    !row.withdrawn &&
    (await visible(p, row.event_id, row.parent_actor, row.parent_object))
    ? row
    : null
}

async function deliverReply(p: Pilot, row: ReplyJob, key: string) {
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
  if (!(await visible(p, row.event_id, row.parent_actor, row.parent_object))) {
    if (row.attempted) await exchange(row.inbox, key, personaReplyActivity(row, 'Delete'))
    await update({ withdrawn: true })
    return
  }
  if (!row.delivered) {
    if (!(await update({ attempted: true }))) return
    await exchange(row.inbox, key, personaReplyActivity(row, 'Create'))
  }
  await update({ delivered: true, due_at: new Date(Date.now() + 10 * 60_000).toISOString() })
}

export async function runReplyWorker() {
  const p = await pilot()
  if (!p) return 0
  const { data } = await createAdminClient().rpc('activitypub_claim_replies').throwOnError()
  const rows = (data ?? []) as ReplyJob[]
  if (!rows.length) return 0
  const key = await signingKey(p)
  const results = await Promise.allSettled(rows.map((row) => deliverReply(p, row, key)))
  if (results.some((r) => r.status === 'rejected'))
    throw new Error('Federated reply delivery pending')
  return rows.length
}
