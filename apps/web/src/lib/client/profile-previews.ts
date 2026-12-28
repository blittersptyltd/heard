import {
  downloadAttachment,
  getPublicProfileRoom,
  isProfilePublic,
  type Attachment,
  type HeardClient,
  type HeardPost,
} from '@heard/core'
import { cachedPublicPreview, MAX_PREVIEW_BYTES } from './media-cache'

// Only share authenticated downloads within this signed-in client, including
// when navigation unmounts Home halfway through a download.
const sessions = new WeakMap<
  HeardClient,
  {
    decoded: Map<string, string>
    pending: Map<string, Promise<string>>
  }
>()

export function imageCache(heard: HeardClient) {
  let session = sessions.get(heard)
  if (!session) {
    session = { decoded: new Map(), pending: new Map() }
    sessions.set(heard, session)
  }
  return session
}

// A profile card may mount before Home has seen the current timeline. Decide
// eligibility from the actual post, never from an attachment URL alone.
function canPersist(heard: HeardClient, post: HeardPost, source: Attachment) {
  const photo = post.images[0]
  return Boolean(
    photo &&
    (photo.thumbnail ?? photo) === source &&
    post.author === heard.userId &&
    !post.wasEncrypted &&
    !post.sensitive &&
    !post.contentWarning &&
    !post.repost &&
    !photo.file &&
    !source.file &&
    photo.info.mimetype !== 'image/gif' &&
    source.info.size > 0 &&
    source.info.size <= MAX_PREVIEW_BYTES &&
    heard.matrix.getRoom(post.roomId)?.getMyMembership() === 'join' &&
    getPublicProfileRoom(heard.matrix)?.roomId === post.roomId &&
    isProfilePublic(heard.matrix),
  )
}

export function loadImage(
  heard: HeardClient,
  source: Attachment,
  post?: HeardPost,
): Promise<string> {
  return requestImage(heard, source, !!post && canPersist(heard, post, source))
}

function requestImage(
  heard: HeardClient,
  source: Attachment,
  publicPreview: boolean,
): Promise<string> {
  const key = source.file?.url ?? source.url
  if (!key) return Promise.reject(new Error('Missing image URL'))
  const { decoded, pending } = imageCache(heard)
  const url = decoded.get(key)
  if (url) return Promise.resolve(url)
  const existing = pending.get(key)
  if (existing) return existing
  const download = () => downloadAttachment(heard.matrix, source)
  const bytes =
    publicPreview && !source.file ? cachedPublicPreview(heard.userId, key, download) : download()
  const work = bytes
    .then(async (blob) => {
      const url = URL.createObjectURL(blob)
      try {
        const image = new Image()
        image.src = url
        await image.decode()
        decoded.set(key, url)
        return url
      } catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
    })
    .finally(() => pending.delete(key))
  pending.set(key, work)
  return work
}

const FIRST_CARDS = 4

export function profilePreviewPlan() {
  return {
    tried: new Set<string>(),
    remaining: FIRST_CARDS * MAX_PREVIEW_BYTES,
    newest: [] as number[],
  }
}

// Home can restore older posts before both owner timelines arrive. Keep the
// first four positions current, allowing at most one set of replacements
// under the same total byte budget. Pagination must not trigger more work.
export function warmProfilePreviews(
  heard: HeardClient,
  posts: HeardPost[],
  plan: ReturnType<typeof profilePreviewPlan>,
) {
  const { tried, newest } = plan
  let cards = 0
  for (const post of posts) {
    if (tried.size >= 2 * FIRST_CARDS || cards === FIRST_CARDS || !plan.remaining) break
    if (post.author !== heard.userId) continue
    cards++
    if (newest.length === FIRST_CARDS && post.ts <= newest[FIRST_CARDS - 1]!) continue

    const photo = post.images[0]
    if (
      !photo ||
      post.sensitive ||
      post.contentWarning ||
      post.repost ||
      photo.info.mimetype === 'image/gif'
    )
      continue
    const preview = photo.thumbnail ?? photo
    const key = preview.file?.url ?? preview.url
    const bytes = preview.info.size
    if (
      !key ||
      tried.has(key) ||
      !(bytes > 0 && bytes <= Math.min(MAX_PREVIEW_BYTES, plan.remaining))
    )
      continue
    if (heard.matrix.getRoom(post.roomId)?.getMyMembership() !== 'join') continue
    const { decoded, pending } = imageCache(heard)
    if (decoded.has(key) || pending.has(key)) continue
    tried.add(key)
    plan.remaining -= bytes
    newest.push(post.ts)
    newest.sort((a, b) => b - a)
    if (newest.length > FIRST_CARDS) newest.pop()
    // A failed speculative request must not prevent a normal load on the profile.
    void loadImage(heard, preview, post).catch(() => {})
  }
}

// Start both owner timelines together instead of waiting for unrelated rooms.
// Keep other history requests serial and strictly within the caller's scope.
export async function loadProfileHistoryFirst(
  heard: HeardClient,
  ids: string[],
  load: (id: string) => Promise<void>,
) {
  const own = heard.profileRoomId
  const priority = new Set(
    own && ids.includes(own) ? [own, getPublicProfileRoom(heard.matrix)?.roomId] : [],
  )
  const results = await Promise.allSettled(
    ids.filter((id) => priority.has(id)).map((id) => load(id)),
  )
  const error = results.find((result) => result.status === 'rejected')
  if (error) throw error.reason
  for (const id of ids) if (!priority.has(id)) await load(id)
}
