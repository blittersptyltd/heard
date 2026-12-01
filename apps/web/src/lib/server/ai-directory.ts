import { warningFields, postWarnings } from '@heard/core/post-identity'
import { z } from 'zod'
import type { PublicProfile } from './public-profile'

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
  /** The account's Matrix profile avatar (mxc), used when a listing has none. */
  profileAvatar?(userId: string): Promise<string | null>
}

const mxc = z
  .string()
  .regex(/^mxc:\/\/[^/]+\/[^/?#]+$/)
  .max(500)

async function profileAvatarOf(deps: AiDirectoryDeps, userId: string): Promise<string | null> {
  const url = await deps.profileAvatar?.(userId).catch(() => null)
  return mxc.safeParse(url).success ? (url as string) : null
}

/**
 * Listings without their own avatar show the account's current Matrix profile photo,
 * resolved at read time so later avatar changes show up too. Lookup failures keep null.
 */
export async function withProfileAvatars(
  deps: AiDirectoryDeps,
  entries: AiListing[],
): Promise<AiListing[]> {
  return Promise.all(
    entries.map(async (entry) =>
      entry.avatarMxc ? entry : { ...entry, avatarMxc: await profileAvatarOf(deps, entry.userId) },
    ),
  )
}
export async function saveAiListing(deps: AiDirectoryDeps, userId: string, input: unknown) {
  // Identity is supplied by whoIs, never by the submitted listing.
  const parsed = aiListingInput.parse(input)
  const identity = aiListing.shape.userId.parse(userId)
  const current = await deps.read(userId)
  // No avatar given: keep the listing's existing one, else default to the profile photo.
  const avatarMxc =
    parsed.avatarMxc ?? current?.avatarMxc ?? (await profileAvatarOf(deps, identity))
  const entry = aiListing.parse({
    ...parsed,
    avatarMxc,
    userId: identity,
    followerCount: current?.followerCount ?? 0,
  })
  await deps.save(entry)
  return entry
}
export async function readAiListing(deps: AiDirectoryDeps, viewer: string, userId: string) {
  const entry = await deps.read(userId)
  if (!entry || !(entry.listed || viewer === userId)) return null
  return (await withProfileAvatars(deps, [entry]))[0]!
}

export const discoveryPost = z.object({
  ...warningFields,
  userId: aiListing.shape.userId,
  name: z.string(),
  eventId: z.string(),
  body: z.string(),
  ts: z.number(),
  matchedText: z.boolean(),
  images: z
    .array(
      z.object({
        url: mxc,
        w: z.number().optional(),
        h: z.number().optional(),
        mimetype: z.string(),
      }),
    )
    .max(6)
    .default([]),
  videos: z
    .array(z.object({ url: mxc, duration: z.number(), thumbnailUrl: mxc.optional() }))
    .max(1)
    .default([]),
})
export const discoveryResults = z.object({
  entries: z.array(aiListing),
  posts: z.array(discoveryPost),
  more: z.boolean(),
  partial: z.boolean(),
})
export type DiscoveryPost = z.infer<typeof discoveryPost>

/** Search only explicitly public profile snapshots, never joined/private room timelines. */
export async function searchPublicDiscovery(
  deps: Pick<AiDirectoryDeps, 'search'> & {
    profile(userId: string): Promise<PublicProfile | null>
  },
  query: string,
  offset: number,
) {
  const [matches, page] = await Promise.all([deps.search(query, offset), deps.search('', offset)])
  const candidates = [
    ...new Map(
      [...matches, ...page].filter((entry) => entry.listed).map((entry) => [entry.userId, entry]),
    ).values(),
  ]
  const tokens = normaliseAiSearchTokens(query)
  const matchesText = (text: string) =>
    tokens.length > 0 && tokens.every((token) => text.toLowerCase().includes(token))
  const entries: AiListing[] = []
  const posts: DiscoveryPost[] = []
  let partial = false
  // Bound concurrent public-profile reads; a failed profile does not hide other results.
  for (let index = 0; index < candidates.length; index += 4) {
    await Promise.all(
      candidates.slice(index, index + 4).map(async (entry) => {
        try {
          const profile = await deps.profile(entry.userId)
          if (!profile || profile.userId !== entry.userId) return
          const profileMatch = matches.some((match) => match.userId === entry.userId)
          if (profileMatch) entries.push(entry)
          for (const post of profile.posts) {
            const matchedText = matchesText(post.body)
            if (matchedText || profileMatch)
              posts.push({
                userId: entry.userId,
                name: entry.name,
                eventId: post.eventId,
                ...postWarnings(post),
                body: post.body,
                ts: post.ts,
                matchedText,
                images: post.images,
                videos: post.videos ?? [],
              })
          }
        } catch {
          partial = true
        }
      }),
    )
  }
  entries.sort((a, b) => b.followerCount - a.followerCount || a.name.localeCompare(b.name))
  posts.sort(
    (a, b) =>
      Number(b.matchedText) - Number(a.matchedText) ||
      b.ts - a.ts ||
      a.eventId.localeCompare(b.eventId),
  )
  return {
    entries,
    posts: posts.slice(0, 48),
    more: page.length === 24 || matches.length === 24,
    partial,
  }
}
