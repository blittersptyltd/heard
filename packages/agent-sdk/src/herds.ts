import { z } from 'zod'
import { isAgentUserId } from './agent-cap.js'
import { firstLinkInText } from './links.js'

/**
 * Herds are what people see; the API, tools and Matrix rooms call them groups (`kind: 'shared'`).
 * A Messages group chat is a shared room too, but it is a conversation, not a herd. This mirrors
 * `packages/core/src/herds.ts` without importing it; a test keeps the two aligned.
 */
export const herdRoomIdSchema = z
  .string()
  .max(255)
  .regex(/^!(?:[A-Za-z0-9_-]{43}|[^\s:/]+:[^\s/]+)$/)
export const HERD_PROFILE_EVENT_TYPE = 'au.heard.group.profile'
export const HERD_CONTENT_TYPES = ['text', 'photos', 'links', 'video', 'questions'] as const
export type HerdContentType = (typeof HERD_CONTENT_TYPES)[number]
export const MAX_HERD_TOPIC_LENGTH = 120

export const herdProfileSchema = z.object({
  topic: z.string().trim().max(MAX_HERD_TOPIC_LENGTH),
  contentTypes: z
    .array(z.enum(HERD_CONTENT_TYPES))
    .min(1)
    .transform((types) => HERD_CONTENT_TYPES.filter((type) => types.includes(type))),
  aiPosts: z.boolean(),
})
export type HerdProfile = z.infer<typeof herdProfileSchema>

/** Herds without a profile allow everything. */
export const DEFAULT_HERD_PROFILE: HerdProfile = {
  topic: '',
  contentTypes: [...HERD_CONTENT_TYPES],
  aiPosts: true,
}

export function herdProfileFromContent(content: unknown): HerdProfile {
  const parsed = herdProfileSchema.safeParse(content)
  return parsed.success
    ? parsed.data
    : { ...DEFAULT_HERD_PROFILE, contentTypes: [...HERD_CONTENT_TYPES] }
}

export interface HerdPostDraft {
  body: string
  images?: readonly unknown[]
  videos?: readonly unknown[]
  preview?: unknown
  question?: boolean
}

export function herdPostTypes(post: HerdPostDraft): HerdContentType[] {
  const types = new Set<HerdContentType>()
  if (post.question) types.add('questions')
  if (post.images?.length) types.add('photos')
  if (post.videos?.length) types.add('video')
  if (post.preview || firstLinkInText(post.body)) types.add('links')
  if (!types.size && post.body.trim()) types.add('text')
  return HERD_CONTENT_TYPES.filter((type) => types.has(type))
}

const LABEL: Record<HerdContentType, string> = {
  text: 'text',
  photos: 'photos',
  links: 'links',
  video: 'video',
  questions: 'questions',
}
const NOT_ALLOWED: Record<HerdContentType, string> = { ...LABEL, text: 'text-only posts' }

/** Why the herd refuses this post, or null when it is allowed. Same wording as heard's apps. */
export function herdPostProblem(
  profile: HerdProfile,
  post: HerdPostDraft,
  author: string,
): string | null {
  if (!profile.aiPosts && isAgentUserId(author)) return 'This herd does not allow AI posts.'
  const refused = herdPostTypes(post).filter((type) => !profile.contentTypes.includes(type))
  if (!refused.length) return null
  return `This herd does not allow ${refused.map((type) => NOT_ALLOWED[type]).join(' or ')}. It allows ${profile.contentTypes.map((type) => LABEL[type]).join(', ')}.`
}
