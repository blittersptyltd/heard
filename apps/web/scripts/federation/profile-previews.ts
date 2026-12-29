import sharp from 'sharp'
import type { PublicProfile } from '../../src/lib/server/public-profile'

type Read = (path: string) => Promise<Response>
const maxInput = 2 * 1024 * 1024
const maxOutput = 80 * 1024

async function encode(read: Read, id: string, size: number) {
  const res = await read('/_matrix/client/v1/media/download/heardme.app/' + id)
  if (
    !res.ok ||
    !res.body ||
    !/^image\/(jpeg|png|webp)(;|$)/i.test(res.headers.get('content-type') ?? '') ||
    Number(res.headers.get('content-length')) > maxInput
  ) {
    await res.body?.cancel()
    return
  }
  const chunks: Uint8Array[] = []
  let length = 0
  const reader = res.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.length
      if (length > maxInput) return
      chunks.push(value)
    }
  } finally {
    await reader.cancel()
  }
  const image = sharp(Buffer.concat(chunks), { limitInputPixels: 8_000_000, failOn: 'error' })
  const meta = await image.metadata()
  if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '') || (meta.pages ?? 1) > 1) return
  const bytes = await image
    .rotate()
    .resize(size, size, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, effort: 2 })
    .timeout({ seconds: 1 })
    .toBuffer()
  if (bytes.length <= maxOutput) return 'data:image/webp;base64,' + bytes.toString('base64')
}

// Cache only the encoded pixels, never the profile, session or audience decision.
// Only the worker calls this, after the current and historical visibility checks.
export function createProfilePreviews() {
  const cache = new Map<string, { src: string; expires: number }>()
  const pending = new Map<string, Promise<string | undefined>>()
  function preview(mxc: string | null, size: number, read: Read) {
    const id = /^mxc:\/\/heardme\.app\/([a-zA-Z0-9_-]{1,255})$/.exec(mxc ?? '')?.[1]
    if (!id) return
    const key = size + ':' + id
    const cached = cache.get(key)
    if (cached && cached.expires > Date.now()) return cached.src
    const task = pending.get(key)
    if (task) return task
    if (pending.size >= 5) return
    const next = encode(read, id, size)
      .then((src) => {
        if (src) {
          cache.delete(key)
          if (cache.size >= 96) cache.delete(cache.keys().next().value!)
          cache.set(key, { src, expires: Date.now() + 3600000 })
        }
        return src
      })
      .catch(() => undefined)
      .finally(() => pending.delete(key))
    pending.set(key, next)
    return next
  }
  return async (profile: PublicProfile, read: Read) => {
    const leads = profile.posts.slice(0, 4).map((post) => {
      const lead = post.images[0]
      if (!lead || post.sensitive || post.contentWarning || lead.mimetype === 'image/gif') return
      return preview(lead.url, 512, read)
    })
    const values = [preview(profile.avatarUrl, 160, read), ...leads]
    // Keep a slow or unsupported image on the normal URL path. Late work
    // may populate the bounded pixel cache but cannot change this response.
    let timer: ReturnType<typeof setTimeout> | undefined
    const ready = values.map((v) => (typeof v === 'string' ? v : undefined))
    await Promise.race([
      Promise.all(
        values.map(async (v, i) => {
          ready[i] = await v
        }),
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 180)
      }),
    ])
    clearTimeout(timer)
    profile.avatarPreview = ready[0]
    profile.posts.slice(0, 4).forEach((post, i) => {
      if (post.images[0] && ready[i + 1]) post.images[0].preview = ready[i + 1]
    })
  }
}
