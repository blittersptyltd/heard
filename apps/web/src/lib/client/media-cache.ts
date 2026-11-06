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

/** Only profile images, never decrypted message attachments. MXC URLs are immutable. */
export async function cachedAvatar(
  account: string,
  http: string,
  load: () => Promise<Blob | null>,
  storage: CacheStorage | undefined = typeof caches === 'undefined' ? undefined : caches,
): Promise<Blob | null> {
  const key = `https://heard.invalid/avatar/${encodeURIComponent(account)}/${encodeURIComponent(http)}`
  let cache: Cache | undefined
  try {
    cache = await storage?.open(AVATAR_CACHE)
    const saved = await cache?.match(key)
    if (saved) return await saved.blob()
  } catch {
    // Storage restrictions must not prevent loading a profile photo.
  }
  const blob = await load()
  if (blob && blob.type.startsWith('image/') && blob.size <= 2_000_000) {
    try {
      await cache?.put(key, new Response(blob))
      const keys = (await cache?.keys()) ?? []
      for (const old of keys.slice(0, Math.max(0, keys.length - 128))) await cache?.delete(old)
    } catch {
      // A full or disabled cache falls back to normal authenticated media.
    }
  }
  return blob
}

export async function clearAvatarCache() {
  try {
    if (typeof caches !== 'undefined') await caches.delete(AVATAR_CACHE)
  } catch {
    // Logout must continue when browser storage is unavailable.
  }
}
