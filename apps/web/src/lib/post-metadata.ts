// The signed web update must work with the original 0.1.30 core package.
import { z } from 'zod'
import {
  warningFields as baseFields,
  postWarnings as baseWarnings,
  type PostWarnings,
} from '@heard/core/post-identity'
export * from '@heard/core/post-identity'
declare module '@heard/core/post-identity' {
  interface PostWarnings {
    disclosure?: Disclosure
  }
}
export const disclosureSchema = z.object({
  aiText: z.boolean().optional(),
  aiMedia: z.array(z.number().int().min(0).max(11)).max(12).optional(),
  automated: z.boolean().optional(),
  assistant: z.boolean().optional(),
  declared: z.boolean().optional(),
})
export type Disclosure = z.infer<typeof disclosureSchema>
export function preserveDisclosure(first: unknown, latest: unknown): Disclosure | undefined {
  const a = disclosureSchema.safeParse(first).data,
    b = disclosureSchema.safeParse(latest).data
  if (!a || !b) return a ?? b
  const media = [...new Set([...(a.aiMedia ?? []), ...(b.aiMedia ?? [])])]
  return {
    ...a,
    ...b,
    ...(media.length ? { aiMedia: media } : {}),
    ...(a.aiText && { aiText: true }),
    ...(a.assistant && { assistant: true }),
    ...(a.automated && { automated: true }),
  }
}
// Match old labels to stable attachment URLs, never to a new file in the same slot.
type Revision = { disclosure?: unknown; images?: unknown; videos?: unknown }
function attachmentIds(revision: Revision) {
  return [revision.images, revision.videos].flatMap((media) =>
    Array.isArray(media)
      ? media.map((item) => (typeof item === 'string' ? item : (item?.file?.url ?? item?.url)))
      : [],
  )
}
export function revisionDisclosure(latest: Revision, previous: Revision[]) {
  const ids = attachmentIds(latest)
  let result = disclosureSchema.safeParse(latest.disclosure).data
  for (const old of previous) {
    const prior = disclosureSchema.safeParse(old.disclosure).data
    if (!prior) continue
    if (prior.aiMedia?.length) {
      const before = attachmentIds(old)
      const marked = new Set(prior.aiMedia.map((n) => before[n]).filter(Boolean))
      prior.aiMedia = ids.flatMap((id, i) => (marked.has(id) ? [i] : []))
    }
    result = preserveDisclosure(prior, result)
  }
  return result
}

export const warningFields = { ...baseFields, disclosure: disclosureSchema.optional() }
export function postWarnings(input: PostWarnings): PostWarnings {
  const disclosure = disclosureSchema.safeParse(input.disclosure).data
  return { ...baseWarnings(input), ...(disclosure && { disclosure }) }
}
