/**
 * Shares one fetch and one object URL per media key among everything showing it, e.g. the same
 * commenter's avatar repeated down a long thread. Entries are reference counted: the object URL
 * is revoked when the last user releases it, so nothing accumulates.
 */
export interface MediaCache {
  acquire(key: string, load: () => Promise<Blob | null>): Promise<string | null>
  release(key: string): void
  size(): number
}

export function createMediaCache(
  toUrl: (blob: Blob) => string = (blob) => URL.createObjectURL(blob),
  revoke: (url: string) => void = (url) => URL.revokeObjectURL(url),
): MediaCache {
  const entries = new Map<string, { refs: number; url: Promise<string | null> }>()
  return {
    acquire(key, load) {
      const existing = entries.get(key)
      if (existing) {
        existing.refs += 1
        return existing.url
      }
      const url = load()
        .then((blob) => (blob ? toUrl(blob) : null))
        .catch(() => null)
      const entry = { refs: 1, url }
      entries.set(key, entry)
      // Failed loads are not cached, so a later mount can try again.
      void url.then((value) => {
        if (value === null && entries.get(key) === entry) entries.delete(key)
      })
      return url
    },
    release(key) {
      const entry = entries.get(key)
      if (!entry) return
      entry.refs -= 1
      if (entry.refs > 0) return
      entries.delete(key)
      void entry.url.then((value) => {
        if (value) revoke(value)
      })
    },
    size: () => entries.size,
  }
}

const AVATAR_CACHE = 'heard-profile-images-v1'
const PREVIEW_CACHE = 'heard-public-profile-previews-v1'
export const MAX_PREVIEW_BYTES = 512 * 1024

/** Only profile images, never decrypted message attachments. MXC URLs are immutable. */
export function cachedAvatar(
  account: string,
  http: string,
  load: () => Promise<Blob | null>,
  storage?: CacheStorage,
) {
  return cachedProfileImage(account, http, load, AVATAR_CACHE, storage)
}

export function cachedPublicPreview(account: string, mxc: string, load: () => Promise<Blob>) {
  return cachedProfileImage(account, mxc, load, PREVIEW_CACHE)
}

async function cachedProfileImage<T extends Blob | null>(
  account: string,
  http: string,
  load: () => Promise<T>,
  name: typeof AVATAR_CACHE | typeof PREVIEW_CACHE,
  storage?: CacheStorage,
): Promise<T | Blob> {
  const preview = name === PREVIEW_CACHE
  const key = `https://heard.invalid/${preview ? 'preview' : 'avatar'}/${encodeURIComponent(account)}/${encodeURIComponent(http)}`
  let cache: Cache | undefined
  try {
    cache = await (storage ?? caches).open(name)
    const saved = await cache?.match(key)
    if (saved) return await saved.blob()
  } catch {
    // Storage restrictions must not prevent loading a profile photo.
  }
  const blob = await load()
  if (
    blob &&
    blob.type.startsWith('image/') &&
    blob.size > 0 &&
    blob.size <= (preview ? MAX_PREVIEW_BYTES : 2_000_000)
  ) {
    try {
      await cache?.put(key, new Response(blob))
      const keys = (await cache?.keys()) ?? []
      for (const old of keys.slice(0, Math.max(0, keys.length - (preview ? 8 : 128))))
        await cache?.delete(old)
    } catch {
      // A full or disabled cache falls back to normal authenticated media.
    }
  }
  return blob
}

export async function clearProfileImageCaches() {
  try {
    if (typeof caches !== 'undefined')
      await Promise.all([caches.delete(AVATAR_CACHE), caches.delete(PREVIEW_CACHE)])
  } catch {
    // Logout must continue when browser storage is unavailable.
  }
}
