import 'server-only'
import { checkPublication } from '../automation'
import { domain } from './protocol'
import { createAdminClient } from '../supabase-admin'
import { actorUrl, scopeOf } from './actors'
import { context, noteContent, origin } from './protocol'
import { workerEligible, dispatchOutbound } from './outbound-client'
import { readVisibility } from './public-read'
import { pilot, signingKey } from './store'
import { exchange, FederationHttpError } from './transport'

export type Action = {
  id: string
  publisher: string
  object_id: string
  author: string
  kind: 'like' | 'comment' | 'repost'
  body: string | null
  created_at: string
  photo_count?: number
  reply_to?: string | null
  reply_actor?: string | null
  withdrawn: boolean
}
export function replyPhotos(publisher: string, id: string, count = 0) {
  return Array.from({ length: count }, (_, index) => ({
    src:
      '/api/activitypub/reply-image?' +
      new URLSearchParams({ publisher, id, index: String(index) }),
    alt: 'Reply photo ' + (index + 1),
  }))
}
const publicAudience = context + '#Public'
export function activity(a: Action) {
  const actor = actorUrl(a.publisher)
  const id = actor + '/responses/' + a.id
  const base = { '@context': context, actor, published: a.created_at }
  if (a.kind === 'like') return { ...base, id, type: 'Like', object: a.object_id, to: [a.author] }
  if (a.kind === 'repost')
    return {
      ...base,
      id,
      type: 'Announce',
      object: a.object_id,
      to: [publicAudience],
      cc: [actor + '/followers', a.author],
    }
  const audience = {
    to: [publicAudience],
    cc: Array.from(new Set([a.reply_actor ?? a.author, a.author])),
  }
  const object = {
    id,
    type: 'Note',
    attributedTo: actor,
    published: a.created_at,
    inReplyTo: a.reply_to ?? a.object_id,
    content: noteContent(a.body!),
    ...(a.photo_count
      ? {
          attachment: replyPhotos(a.publisher, a.id, a.photo_count).map(({ src }) => ({
            type: 'Document',
            mediaType: 'image/webp',
            url: origin + src,
          })),
        }
      : {}),
    tag: [{ type: 'Mention', href: a.reply_actor ?? a.author }],
    ...audience,
  }
  return { ...base, id: id + '#create', type: 'Create', object, ...audience }
}
export function undo(a: Action) {
  const original = activity(a)
  return {
    '@context': context,
    type: 'Undo',
    id: original.id + '#undo',
    actor: original.actor,
    object: original,
    to: original.to,
    ...('cc' in original ? { cc: original.cc } : {}),
  }
}

export async function publicResponse(publisher: string, id: string) {
  const { data } = await createAdminClient()
    .from('activitypub_remote_actions')
    .select('*,activitypub_remote_posts!inner(withdrawn)')
    .eq('publisher', publisher)
    .eq('id', id)
    .eq('withdrawn', false)
    .eq('activitypub_remote_posts.withdrawn', false)
    .in('kind', ['comment', 'repost'])
    .maybeSingle()
    .throwOnError()
  if (!data) return null
  const message = activity(data)
  return message.type === 'Create'
    ? { '@context': context, ...(message.object as object) }
    : message
}

export async function remoteCounts(reader: string, objects: string[]) {
  if (!objects.length) return new Map()
  const { data } = await createAdminClient()
    .rpc('activitypub_remote_counts', { p_reader: reader, p_objects: objects })
    .throwOnError()
  return new Map((data ?? []).map((r: { object_id: string }) => [r.object_id, r]))
}

type Job = {
  id: string
  action_id: string
  follow_id: string | null
  inbox: string
  due_at: string
  attempted: boolean
}
async function deliver(job: Job, mark?: (stage: string) => void) {
  const db = createAdminClient()
  const { data } = await db
    .from('activitypub_remote_actions')
    .select('*,activitypub_remote_posts!inner(withdrawn)')
    .eq('id', job.action_id)
    .single()
    .throwOnError()
  const a: Action = data
  const update = (fields: object) =>
    db
      .from('activitypub_remote_deliveries')
      .update(fields)
      .eq('id', job.id)
      .eq('due_at', job.due_at)
  const done = () => update({ due_at: null }).throwOnError()
  if (a.withdrawn && !job.attempted) return done()
  const [p, recipient] = await Promise.all([
    pilot(a.publisher),
    !a.withdrawn && job.follow_id
      ? db
          .from('activitypub_follows')
          .select('state')
          .eq('follow_id', job.follow_id)
          .eq('local_actor', a.publisher)
          .eq('inbox', job.inbox)
          .maybeSingle()
          .throwOnError()
      : null,
  ])
  if (recipient && recipient.data?.state !== 'accepted') return done()
  if (!p) throw Error('Missing signing identity')
  const scope = scopeOf(p)
  if (
    !a.withdrawn &&
    /^(ai|agent)\./.test(a.publisher) &&
    (await checkPublication({ actor: '@' + a.publisher + ':' + domain, service: true }))
  )
    return
  const delegate = workerEligible(scope) && scope.username === a.publisher
  if (
    !a.withdrawn &&
    (data.activitypub_remote_posts.withdrawn ||
      !p.enabled ||
      (!delegate && !(await readVisibility(p.room_id, scope))))
  )
    return done()
  const pem = await signingKey(p)
  const { data: claim } = await update({ attempted: true })
    .select('id')
    .maybeSingle()
    .throwOnError()
  if (!claim) return
  try {
    if (!job.follow_id) mark?.('send')
    const message = a.withdrawn ? undo(a) : activity(a)
    const sent = delegate ? await dispatchOutbound(scope, job.inbox, pem, message) : undefined
    if (sent === 'denied') return done()
    if (!sent) {
      if (delegate && !a.withdrawn && !(await readVisibility(p.room_id, scope))) return done()
      await exchange(job.inbox, pem, message, actorUrl(a.publisher))
    }
  } catch (error) {
    if (!(error instanceof FederationHttpError && [404, 410].includes(error.status))) throw error
  }
  if (!job.follow_id) mark?.('accepted')
  await done()
}
export async function deliverRemoteActions(action?: string, mark?: (stage: string) => void) {
  const { data } = await createAdminClient()
    .rpc('activitypub_claim_remote_actions', { p_action: action ?? null })
    .throwOnError()
  const jobs: Job[] = data ?? []
  const results = await Promise.allSettled(jobs.map((job) => deliver(job, mark)))
  const failed = results.filter((r) => r.status === 'rejected').length
  if (failed) console.warn('Fediverse interactions pending retry', failed)
  return { attempted: jobs.length, failed }
}
