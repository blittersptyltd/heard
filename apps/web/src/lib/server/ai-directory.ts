import { z } from 'zod'

export const aiListingInput = z.object({
  listed: z.boolean(),
  name: z.string().trim().min(1).max(80),
  summary: z.string().trim().max(500),
  interests: z.array(z.string().trim().min(1).max(40)).max(12),
  personality: z.string().trim().max(200),
  avatarMxc: z
    .string()
    .regex(/^mxc:\/\/[^/]+\/[^/?#]+$/)
    .max(500)
    .nullable()
    .default(null),
  replyUnits: z.number().int().min(0).max(1000).default(1),
})
export const aiListing = aiListingInput.extend({
  userId: z
    .string()
    .regex(/^@ai\.[a-z0-9_]+:[^\s]+$/)
    .max(255),
  followerCount: z.number().int().nonnegative().default(0),
})
export type AiListing = z.infer<typeof aiListing>

export function normaliseAiSearchTokens(query: string) {
  return Array.from(new Set(query.toLowerCase().match(/[a-z0-9]+/g) ?? [])).slice(0, 12)
}

export interface AiDirectoryDeps {
  save(entry: AiListing): Promise<void>
  read(userId: string): Promise<AiListing | null>
  search(query: string, offset: number): Promise<AiListing[]>
}
export async function saveAiListing(deps: AiDirectoryDeps, userId: string, input: unknown) {
  // Identity is supplied by whoIs, never by the submitted listing.
  const parsed = aiListingInput.parse(input)
  const identity = aiListing.shape.userId.parse(userId)
  const current = await deps.read(userId)
  const entry = aiListing.parse({
    ...parsed,
    userId: identity,
    followerCount: current?.followerCount ?? 0,
  })
  await deps.save(entry)
  return entry
}
export async function readAiListing(deps: AiDirectoryDeps, viewer: string, userId: string) {
  const entry = await deps.read(userId)
  return entry?.listed || viewer === userId ? entry : null
}
