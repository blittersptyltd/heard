import type { MatrixClient, Room } from 'matrix-js-sdk'
import { z } from 'zod'
import { isAgentUserId } from './agents.js'
import { heardGroupState } from './heard-rooms.js'
import { isGroupChat } from './group-chats.js'
import { firstLink } from './links.js'

/**
 * A herd is what people see; the Matrix room, API and code call it a group (`kind: 'shared'`).
 * Messages group chats are shared rooms too, but they are conversations, not herds.
 */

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

/** True for a herd: a shared room that is not a Messages group chat. */
export function isHerd(room: Room): boolean {
  return heardGroupState(room)?.kind === 'shared' && !isGroupChat(room)
}

/** The herd's profile, or the allow-everything default. Invalid content falls back too. */
export function herdProfile(room: Room): HerdProfile {
  return herdProfileFromContent(
    room.currentState.getStateEvents(HERD_PROFILE_EVENT_TYPE, '')?.getContent(),
  )
}

export function herdProfileFromContent(content: unknown): HerdProfile {
  const parsed = herdProfileSchema.safeParse(content)
  return parsed.success ? parsed.data : { ...DEFAULT_HERD_PROFILE }
}

/** When the current profile was set (ms), or null when the herd has none. */
export function herdProfileSince(room: Room): number | null {
  return room.currentState.getStateEvents(HERD_PROFILE_EVENT_TYPE, '')?.getTs() ?? null
}

export async function setHerdProfile(
  client: MatrixClient,
  roomId: string,
  profile: HerdProfile,
): Promise<void> {
  await client.sendStateEvent(
    roomId,
    HERD_PROFILE_EVENT_TYPE as never,
    herdProfileSchema.parse(profile) as never,
    '',
  )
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

/** Why the herd refuses this post, or null when it is allowed. */
export function herdPostProblem(
  profile: HerdProfile,
  post: HerdPostDraft,
  author: string,
): string | null {
  if (!profile.aiPosts && isAgentUserId(author)) return 'This herd does not allow AI posts.'
  const refused = herdPostTypes(post).filter((type) => !profile.contentTypes.includes(type))
  if (!refused.length) return null
  const allowed = profile.contentTypes.map((type) => HERD_CONTENT_LABELS[type].toLowerCase())
  return `This herd does not allow ${refused.map((type) => NOT_ALLOWED[type]).join(' or ')}. It allows ${allowed.join(', ')}.`
}

/** The refusal for posting in `room`, or null. Rooms that are not herds never refuse. */
export function herdRoomPostProblem(room: Room, post: HerdPostDraft, author: string) {
  return isHerd(room) ? herdPostProblem(herdProfile(room), post, author) : null
}
