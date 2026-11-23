import { z } from 'zod'

export const MAX_HERD_TAGS = 12
export const MAX_HERD_TAG_LENGTH = 40

/** Display labels only; canonical vocabulary mapping is a separate matching feature. */
export const normalizeHerdTag = (tag: string) =>
  tag.normalize('NFKC').trim().replace(/^#+/, '').trim().replace(/\s+/g, ' ').toLowerCase()

export const herdTagsSchema = z
  .array(z.string().transform(normalizeHerdTag).pipe(z.string().min(1).max(MAX_HERD_TAG_LENGTH)))
  .max(MAX_HERD_TAGS)
  .transform((tags) => [...new Set(tags)])
