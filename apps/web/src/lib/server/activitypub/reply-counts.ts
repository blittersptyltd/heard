import 'server-only'
import { bodyLinks, linkUrlSchema } from '@heard/core/links'
import { mastodonStatusId } from '../../mastodon'
import { exchange, remoteUrl } from './transport'
import { visibleReplyCount } from './remote-thread'

type Summary = {
  comments: number
  likes?: number
  reposts?: number
  visible?: number
  preview?: NonNullable<ReturnType<typeof linkCard>>['preview']
}
const cache = new Map<string, { until: number; summary: Summary; image?: string }>()
const pending = new Map<string, Promise<number | undefined>>()
const total = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

const label = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : ''

// Read only ordinary public link cards. Never import embed HTML or fetch the article.
function linkCard(row: Record<string, unknown>) {
  if (row.sensitive !== false || row.spoiler_text !== '' || row.reblog !== null) return
  const card = row.card as Record<string, unknown> | null
  if (card?.type !== 'link') return
  const url = linkUrlSchema.safeParse(card.url)
  const title = label(card.title, 300)
  if (!title || !url.success) return
  let image: string | undefined
  if (typeof card.image === 'string') {
    try {
      image = remoteUrl(card.image).href
    } catch {
      // A malformed thumbnail must not suppress the title or the engagement counts.
    }
  }
  const author = label(card.author_name, 150)
  return {
    image,
    preview: {
      url: url.data,
      title,
      description: author ? 'By ' + author : label(card.description, 600),
      provider: label(card.provider_name, 120) || undefined,
      hasImage: !!image,
    },
  }
}

export async function previewImage(object: string, body: string) {
  // A separate server instance may handle media. Resolve by stored object ID only.
  const preview = (await replyCounts([object]))[object]?.preview
  if (!preview?.hasImage || !bodyLinks(body, preview.url)) return
  const entry = cache.get(object)
  return entry?.summary.preview === preview ? entry.image : undefined
}

// Cap context lookups independently of the cheap status batches. Keep only
// direct reply counts in the shared cache, never bodies or viewer actions.
async function verifyReplies(counts: Record<string, Summary>) {
  const queue = Object.entries(counts)
    .filter(([, v]) => v.comments > 0 && v.visible === undefined)
    .slice(0, 8)
  const deadline = Date.now() + 3500
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (queue.length && Date.now() < deadline) {
        const [object, summary] = queue.shift()!
        const request =
          pending.get(object) ??
          visibleReplyCount(object)
            .catch(() => undefined)
            .finally(() => pending.delete(object))
        pending.set(object, request)
        const visible = await request
        if (visible !== undefined) summary.visible = visible
      }
    }),
  )
}

export async function replyCounts(objects: string[], verify = false) {
  const counts: Record<string, Summary> = {}
  const servers = new Map<string, Map<string, string>>()
  for (const object of new Set(objects)) {
    const entry = cache.get(object)
    if (entry && entry.until > Date.now()) {
      counts[object] = entry.summary
      continue
    }
    let url: URL
    try {
      url = remoteUrl(object)
    } catch {
      continue
    }
    const id = mastodonStatusId(url)
    if (!id) continue
    const group = servers.get(url.origin) ?? new Map()
    group.set(id, object)
    servers.set(url.origin, group)
  }
  const jobs: (() => Promise<void>)[] = []
  for (const [origin, group] of servers) {
    const ids = [...group.keys()]
    while (ids.length) {
      const params = new URLSearchParams(ids.splice(0, 15).map((id) => ['id[]', id]))
      jobs.push(async () => {
        const bytes = await exchange(origin + '/api/v1/statuses?' + params, null)
        const rows = JSON.parse(bytes.toString())
        if (!Array.isArray(rows)) return
        for (const row of rows) {
          const object = group.get(row?.id)
          if (!object || row.uri !== object || row.visibility !== 'public') continue
          const comments = total(row.replies_count)
          if (comments === undefined) continue
          const card = linkCard(row)
          const summary = {
            comments,
            preview: card?.preview,
            likes: total(row.favourites_count),
            reposts: total(row.reblogs_count),
          }
          counts[object] = summary
          if (cache.size >= 2000) cache.delete(cache.keys().next().value!)
          cache.set(object, { until: Date.now() + 120000, summary, image: card?.image })
        }
      })
    }
  }
  // Skip the tail of a very fragmented feed if several instances time out.
  const deadline = Date.now() + 7000
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (jobs.length && Date.now() < deadline) await jobs.shift()!().catch(() => {})
    }),
  )
  if (verify) await verifyReplies(counts)
  return counts
}
