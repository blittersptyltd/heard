import 'server-only'
import { mastodonStatusId } from '../../mastodon'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actorUrl, scopeOf } from './actors'
import { domain, origin } from './protocol'
import { exchange, remoteUrl } from './transport'
import { remoteCounts, replyPhotos } from './remote-actions'
import { readAccount } from './subscriptions'
import { publicText, note, publicAudience } from './timeline'
import { pilot } from './store'
import { visibleRoom } from './source'

const reply = z.object({
  id: z
    .string()
    .regex(/^\d{1,32}$/)
    .optional(),
  uri: z.string().max(2048),
  media_attachments: z
    .array(
      z.object({ type: z.string(), url: z.string().nullish(), description: z.string().nullish() }),
    )
    .optional()
    .catch([]),
  in_reply_to_id: z.string(),
  // Unlisted replies are readable within an anonymous public discussion only.
  visibility: z.enum(['public', 'unlisted']),
  favourites_count: z.number().int().nonnegative().optional().catch(undefined),
  content: z.string(),
  account: z.object({
    acct: z.string().min(1).max(255),
    display_name: z.string().optional(),
    url: z.string().optional(),
    avatar_static: z.string().optional(),
  }),
  created_at: z.iso.datetime({ offset: true }),
  sensitive: z.boolean(),
  spoiler_text: z.string(),
})
function external(value?: string) {
  if (!value) return
  try {
    return remoteUrl(value).href
  } catch {
    return
  }
}

// Only accept portraits supplied by this post's public context. Do not accept an
// arbitrary image URL from a client or connect a visitor directly to a remote CDN.
const portraits = new Map<string, { until: number; urls: Map<string, string> }>()
const pending = new Map<string, Promise<unknown>>()
export async function replyPortrait(object: string, key: string, image = false) {
  if (!/^[a-f0-9]{64}$/.test(key)) return
  if ((portraits.get(object)?.until ?? 0) <= Date.now()) {
    // A different server instance may handle the lazy image requests.
    const load =
      pending.get(object) ?? mastodonReplies(object).finally(() => pending.delete(object))
    pending.set(object, load)
    await load
  }
  return portraits.get(object)?.urls.get(image ? 'image:' + key : key)
}

// Mastodon exposes public replies by numeric status ID. Never submit the
// reader's credentials to that API or trust it to speak for a Heard user.
async function contextReplies(object: string) {
  const url = remoteUrl(object)
  const statusId = mastodonStatusId(url)
  if (!statusId) return null
  const bytes = await exchange(url.origin + '/api/v1/statuses/' + statusId + '/context', null)
  const { descendants } = z
    .object({ descendants: z.array(z.unknown()) })
    .parse(JSON.parse(bytes.toString()))
  // Context IDs belong to this instance. Map them to canonical URIs before
  // merging local responses, even when children precede their parents.
  const valid = descendants.flatMap((item) => {
    const parsed = reply.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
  const ids = new Map([[statusId, object]])
  const seen = new Set<string>([object])
  const rows = []
  let pending = valid
  while (pending.length && rows.length < 80) {
    const waiting: typeof valid = []
    for (const r of pending) {
      const parentId = ids.get(r.in_reply_to_id)
      if (!parentId) {
        waiting.push(r)
        continue
      }
      if (seen.has(r.uri) || (r.id && ids.has(r.id))) continue
      seen.add(r.uri)
      if (r.id) ids.set(r.id, r.uri)
      const name = r.account.acct.includes('@') ? r.account.acct : r.account.acct + '@' + url.host
      // Retain local IDs as bridges only. Read local text and visibility from Heard.
      if (name.toLowerCase().endsWith('@' + domain) || r.uri.startsWith('https://' + domain + '/'))
        continue
      rows.push({ r, name, parentId })
      if (rows.length >= 80) break
    }
    if (waiting.length === pending.length) break
    pending = waiting
  }
  return rows
}
export async function visibleReplyCount(object: string) {
  return (await contextReplies(object))?.length
}

export async function mastodonReplies(object: string) {
  const rows = await contextReplies(object)
  if (!rows) return null
  const urls = new Map<string, string>()
  const entries = rows.map(({ r, name, parentId }) => ({
    ...(parentId === object ? {} : { parentId }),
    id: r.uri,
    sourceLikes: r.favourites_count,
    photos:
      r.sensitive || r.spoiler_text
        ? []
        : (r.media_attachments ?? []).slice(0, 4).flatMap((m) => {
            const src = m.type === 'image' && external(m.url ?? undefined)
            if (!src) return []
            const key = createHash('sha256').update(src).digest('hex')
            urls.set('image:' + key, src)
            return [{ key, alt: m.description?.slice(0, 1000) || 'Reply photo' }]
          }),
    name: r.account.display_name?.trim().slice(0, 100) || '@' + name,
    handle: '@' + name,
    profile: external(r.account.url),
    icon: external(r.account.avatar_static),
    body: r.spoiler_text || (r.sensitive ? 'Sensitive content' : publicText(r.content)),
    created: r.created_at,
  }))
  const comments = entries.map(({ icon, ...entry }) => {
    const portrait = icon && createHash('sha256').update(icon).digest('hex')
    if (icon && portrait) urls.set(portrait, icon)
    return { ...entry, portrait }
  })
  if (portraits.size >= 32) portraits.delete(portraits.keys().next().value!)
  portraits.set(object, { urls, until: Date.now() + 300_000 })
  return comments
}
async function localReplies(object: string) {
  const { data } = await createAdminClient()
    .from('activitypub_remote_actions')
    .select('id,publisher,body,created_at,photo_count,reply_to')
    .eq('object_id', object)
    .eq('kind', 'comment')
    .eq('withdrawn', false)
    .order('created_at', { ascending: false })
    .limit(80)
    .throwOnError()
  const visible = new Set<string>()
  await Promise.all(
    [...new Set(data.map((r) => r.publisher as string))].map(async (name) => {
      const p = await pilot(name)
      if (p?.enabled && (await visibleRoom(p.room_id, scopeOf(p)))) visible.add(name)
    }),
  )
  return data
    .filter((r) => visible.has(r.publisher))
    .map((r) => ({
      id: actorUrl(r.publisher) + '/responses/' + r.id,
      parentId: r.reply_to,
      name: '@' + r.publisher,
      userId: '@' + r.publisher + ':' + domain,
      body: r.body,
      photos: replyPhotos(r.publisher, r.id, r.photo_count),
      created: r.created_at,
    }))
}

export async function replyRecipient(parent: string, id: string, key: string, local: string) {
  if (id.startsWith(origin + '/ap/')) {
    const found = (await localReplies(parent)).find((c) => c.id === id)
    return found ? { author: id.split('/responses/')[0]!, inbox: null } : null
  }
  const match = (await mastodonReplies(parent))?.find((c) => c.id === id)
  if (!match) return null
  const bytes = await exchange(id, key, undefined, local)
  const n = note.parse(JSON.parse(bytes.toString()))
  if (
    n.id !== id ||
    n.inReplyTo !== (match.parentId ?? parent) ||
    !publicAudience(n) ||
    remoteUrl(id).origin !== remoteUrl(n.attributedTo).origin
  )
    return null
  const { inbox } = await readAccount(n.attributedTo, key, local)
  return { author: n.attributedTo, inbox }
}

export async function discussion(object: string, reader: string) {
  const [remote, local] = await Promise.all([
    mastodonReplies(object).catch(() => null),
    localReplies(object),
  ])
  const entries = [...local, ...(remote ?? [])].sort(
    (a, b) => Date.parse(a.created) - Date.parse(b.created),
  )
  const counts = await remoteCounts(
    reader,
    entries.map((c) => c.id),
  )
  return {
    comments: entries.map((c) => {
      const stats = counts.get(c.id)
      const sourceLikes = 'sourceLikes' in c ? c.sourceLikes : undefined
      return { ...c, liked: stats?.liked ?? false, likes: sourceLikes ?? stats?.likes ?? 0 }
    }),
    partial: remote === null,
  }
}
