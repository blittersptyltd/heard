import 'server-only'
import { mastodonAccount } from '../../mastodon'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actorUrl } from './actors'
import { context } from './protocol'
import { pilot, signingKey } from './store'
import { note, sameHost, timelineContent } from './timeline'
import { exchange, FederationHttpError, InvalidActivity, remoteUrl } from './transport'

const limit = 20
const pages = 6
const audience = context + '#Public'
type Post = z.infer<typeof note>
const numeric = z.string().regex(/^\d{1,32}$/)
const account = z.object({ id: numeric, uri: z.string() })
const status = z.object({
  id: numeric,
  uri: z.string(),
  url: z.string().nullable(),
  account,
  visibility: z.literal('public'),
  in_reply_to_id: z.null(),
  reblog: z.null(),
  content: z.string(),
  created_at: z.string(),
  edited_at: z.string().nullish(),
  sensitive: z.boolean(),
  spoiler_text: z.string(),
  media_attachments: z.array(
    z.object({ type: z.string(), url: z.string(), description: z.string().nullish() }),
  ),
})
const mediaTypes: Record<string, string> = {
  jpg: 'jpeg',
  jpeg: 'jpeg',
  png: 'png',
  gif: 'gif',
  webp: 'webp',
  avif: 'avif',
}

function mastodonNote(value: unknown, actor: string, id: string) {
  const parsed = status.safeParse(value)
  if (!parsed.success) return null
  const s = parsed.data
  if (s.account.uri !== actor || s.account.id !== id || s.uri !== actor + '/statuses/' + s.id)
    return null
  return {
    type: 'Note',
    id: s.uri,
    attributedTo: actor,
    url: s.url ?? s.uri,
    to: [audience],
    published: s.created_at,
    updated: s.edited_at ?? undefined,
    content: s.content,
    sensitive: s.sensitive,
    summary: s.spoiler_text,
    attachment: s.media_attachments.flatMap((m) => {
      if (m.type !== 'image') return []
      const ext = /\.(jpe?g|png|gif|webp|avif)(?:[?#]|$)/i.exec(m.url)?.[1]?.toLowerCase()
      return ext
        ? [
            {
              type: 'Image',
              mediaType: 'image/' + mediaTypes[ext],
              url: m.url,
              name: m.description ?? undefined,
            },
          ]
        : []
    }),
  }
}

function add(posts: Map<string, Post>, actor: string, value: unknown) {
  const parsed = note.safeParse(value)
  if (!parsed.success) return
  const p = parsed.data
  if (p.attributedTo !== actor || p.inReplyTo || ![p.to].flat().includes(audience)) return
  try {
    if (!sameHost(p.id, actor)) return
    if (p.url && !sameHost(p.url.split('#')[0]!, actor)) p.url = p.id
  } catch {
    return
  }
  if (!posts.has(p.id)) posts.set(p.id, p)
}

async function read(url: string, key: string | null = null, local?: string): Promise<unknown> {
  return JSON.parse((await exchange(url, key, undefined, local)).toString())
}

// On Mastodon, use the public account API so replies and boosts don't crowd
// originals out of the first page. No access token or reader signature is sent.
async function mastodon(actor: string, target: NonNullable<ReturnType<typeof mastodonAccount>>) {
  const base = remoteUrl(actor).origin + '/api/v1/accounts/'
  const user = account.safeParse(await read(target.endpoint))
  if (!user.success || user.data.uri !== actor || (target.id && user.data.id !== target.id))
    return null
  const posts = new Map<string, Post>()
  let cursor = ''
  for (let page = 0; page < pages && posts.size < limit; page++) {
    const params = new URLSearchParams({
      limit: String(limit),
      exclude_replies: 'true',
      exclude_reblogs: 'true',
    })
    if (cursor) params.set('max_id', cursor)
    const items = z
      .array(z.unknown())
      .parse(await read(base + user.data.id + '/statuses?' + params))
    for (const item of items) {
      add(posts, actor, mastodonNote(item, actor, user.data.id))
      if (posts.size === limit) break
    }
    if (!items.length) break
    const last = z.object({ id: numeric }).parse(items.at(-1))
    if (last.id === cursor) break
    cursor = last.id
  }
  return [...posts.values()]
}

const link = z.union([z.string(), z.object({ id: z.string() }).transform((v) => v.id)])
const collection = z.object({
  orderedItems: z.array(z.unknown()).optional(),
  items: z.array(z.unknown()).optional(),
  first: link.nullish(),
  next: link.nullish(),
})
const create = z.object({ type: z.literal('Create'), actor: z.string(), object: z.unknown() })

export async function recentPosts(actor: string, reader: string, key: () => Promise<string>) {
  const target = mastodonAccount(remoteUrl(actor))
  if (target) {
    try {
      const posts = await mastodon(actor, target)
      if (posts) return posts
    } catch (error) {
      if (
        !(error instanceof FederationHttpError && [401, 403, 404, 405].includes(error.status)) &&
        !(error instanceof SyntaxError)
      )
        throw error
    }
  }

  // Other servers expose ordered Create activities. Do not follow arbitrary
  // cross-origin pagination links with the local actor's signature.
  const pem = await key()
  const local = actorUrl(reader)
  const profile = z
    .object({ id: z.literal(actor), outbox: link })
    .parse(await read(actor, pem, local))
  const seen = new Set<string>()
  const posts = new Map<string, Post>()
  let url: string | undefined = profile.outbox
  while (url && seen.size <= pages && !seen.has(url) && posts.size < limit) {
    if (!sameHost(url, actor)) throw new InvalidActivity('Invalid outbox')
    seen.add(url)
    const page = collection.parse(await read(url, pem, local))
    const items = page.orderedItems ?? page.items
    for (const item of items ?? []) {
      const activity = create.safeParse(item)
      if (activity.success && activity.data.actor === actor) add(posts, actor, activity.data.object)
      if (posts.size === limit) break
    }
    url = (items ? page.next : page.first) ?? undefined
  }
  return [...posts.values()]
}

type Job = {
  id: string
  reader: string
  actor: string
  history_due_at: string
  history_attempts: number
}
const jobs = () => createAdminClient().from('activitypub_subscriptions')

async function importHistory(job: Job) {
  const attempt = job.history_attempts + 1
  const lease = new Date(
    Date.now() + Math.min(180000 * 2 ** Math.min(attempt - 1, 5), 3600000),
  ).toISOString()
  const { data } = await jobs()
    .update({ history_due_at: lease, history_attempts: attempt })
    .eq('id', job.id)
    .eq('state', 'accepted')
    .eq('history_due_at', job.history_due_at)
    .select('id')
    .maybeSingle()
    .throwOnError()
  if (!data) return
  const identity = await pilot(job.reader)
  if (!identity?.enabled) throw Error('Inactive local actor')
  const posts = await recentPosts(job.actor, job.reader, () => signingKey(identity))
  // Reuse the inbox's monotonic write. Redeliveries, newer edits and
  // withdrawals win, and a concurrent unfollow prevents subsequent inserts.
  for (const post of posts) {
    const { href, body, photos } = timelineContent(post)
    await createAdminClient()
      .rpc(
        post['https://heardme.app/ns/disclosure']
          ? 'heard_remote_disclosed'
          : 'activitypub_remote_event',
        {
          ...(post['https://heardme.app/ns/disclosure'] && {
            p_disclosure: post['https://heardme.app/ns/disclosure'],
          }),
          p_sub: job.id,
          p_activity: post.id,
          p_object: post.id,
          p_author: job.actor,
          p_href: href,
          p_body: body,
          p_photos: photos,
          p_published: post.published,
          p_changed: post.updated ?? post.published,
          p_withdrawn: false,
        },
      )
      .throwOnError()
  }
  await jobs()
    .update({ history_due_at: null })
    .eq('id', job.id)
    .eq('history_due_at', lease)
    .eq('state', 'accepted')
    .throwOnError()
}

export async function runHistory() {
  const { data } = await jobs()
    .select('id,reader,actor,history_due_at,history_attempts')
    .eq('state', 'accepted')
    .lte('history_due_at', new Date().toISOString())
    .order('history_due_at')
    .limit(4)
    .throwOnError()
  const results = await Promise.allSettled((data ?? []).map(importHistory))
  const failed = results.filter((r) => r.status === 'rejected')
  for (const failure of failed) {
    const e = failure.reason
    console.warn(
      'Federated history pending retry',
      e instanceof FederationHttpError ? e.status : e instanceof Error ? e.name : 'database',
    )
  }
  return { attempted: results.length, failed: failed.length }
}
