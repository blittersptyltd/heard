import {
  downloadAttachment,
  getPublicProfileRoom,
  type Attachment,
  type HeardClient,
  type HeardPost,
} from '@heard/core'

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

export function loadImage(heard: HeardClient, source: Attachment): Promise<string> {
  const key = source.file?.url ?? source.url
  if (!key) return Promise.reject(new Error('Missing image URL'))
  const { decoded, pending } = imageCache(heard)
  const url = decoded.get(key)
  if (url) return Promise.resolve(url)
  const existing = pending.get(key)
  if (existing) return existing
  const work = downloadAttachment(heard.matrix, source)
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

// Read from the already-authorized Home timeline, newest first. Only warm
// the first still photo on each card, never a whole carousel or a large original.
export function warmProfilePreviews(heard: HeardClient, posts: HeardPost[], tried: Set<string>) {
  let cards = 0
  for (const post of posts) {
    if (tried.size >= 4 || cards === 4) break
    if (post.author !== heard.userId) continue
    cards++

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
    if (!key || tried.has(key) || !(preview.info.size > 0 && preview.info.size <= 512 * 1024))
      continue
    if (heard.matrix.getRoom(post.roomId)?.getMyMembership() !== 'join') continue
    if (imageCache(heard).decoded.has(key)) continue
    tried.add(key)
    // A failed speculative request must not prevent a normal load on the profile.
    void loadImage(heard, preview).catch(() => {})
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
