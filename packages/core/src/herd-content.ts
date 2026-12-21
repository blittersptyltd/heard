// Pure content validation shared by browser clients and server routes.
import { z } from 'zod'
import { firstLink } from './links.js'

/** v12 IDs are the URL-safe hash of the create event. Earlier IDs include a server name. */
export const herdRoomIdSchema = z
  .string()
  .max(255)
  .regex(/^!(?:[A-Za-z0-9_-]{43}|[^\s:/]+:[^\s/]+)$/)

/** Room state with a herd's structured profile. Admin-only, like other group state. */
export const HERD_PROFILE_EVENT_TYPE = 'au.heard.group.profile'

export const HERD_CONTENT_TYPES = ['text', 'photos', 'links', 'video', 'questions'] as const
export type HerdContentType = (typeof HERD_CONTENT_TYPES)[number]

export const HERD_CONTENT_LABELS: Record<HerdContentType, string> = {
  text: 'Text',
  photos: 'Photos',
  links: 'Links',
  video: 'Video',
  questions: 'Questions',
}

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

/** Herds without a profile (every herd made before profiles) allow everything. */
export const DEFAULT_HERD_PROFILE: HerdProfile = {
  topic: '',
  contentTypes: [...HERD_CONTENT_TYPES],
  aiPosts: true,
}

export interface HerdPostDraft {
  body: string
  images?: readonly unknown[]
  videos?: readonly unknown[]
  preview?: unknown
  question?: boolean
}

/**
 * The content types a post uses. Text with a photo, video or link counts as that media (the
 * caption needs no "text" permission); text on its own is "text"; a question is "questions".
 */
export function herdPostTypes(post: HerdPostDraft): HerdContentType[] {
  const types = new Set<HerdContentType>()
  if (post.question) types.add('questions')
  if (post.images?.length) types.add('photos')
  if (post.videos?.length) types.add('video')
  if (post.preview || firstLink(post.body)) types.add('links')
  if (!types.size && post.body.trim()) types.add('text')
  return HERD_CONTENT_TYPES.filter((type) => types.has(type))
}

const NOT_ALLOWED: Record<HerdContentType, string> = {
  text: 'text-only posts',
  photos: 'photos',
  links: 'links',
  video: 'video',
  questions: 'questions',
}

export function herdContentProblem(profile: HerdProfile, post: HerdPostDraft): string | null {
  const refused = herdPostTypes(post).filter((type) => !profile.contentTypes.includes(type))
  if (!refused.length) return null
  const allowed = profile.contentTypes.map((type) => HERD_CONTENT_LABELS[type].toLowerCase())
  return `This herd does not allow ${refused.map((type) => NOT_ALLOWED[type]).join(' or ')}. It allows ${allowed.join(', ')}.`
}
