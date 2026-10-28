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
