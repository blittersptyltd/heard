import type { MatrixClient, Room } from 'matrix-js-sdk'
import { isAgentUserId } from './agents.js'
import { heardGroupState } from './heard-rooms.js'
import { isGroupChat } from './group-chats.js'
import {
  HERD_PROFILE_EVENT_TYPE,
  herdProfileSchema,
  DEFAULT_HERD_PROFILE,
  herdContentProblem,
  type HerdProfile,
  type HerdPostDraft,
} from './herd-content.js'
export * from './herd-content.js'

/**
 * A herd is what people see; the Matrix room, API and code call it a group (`kind: 'shared'`).
 * Messages group chats are shared rooms too, but they are conversations, not herds.
 */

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

/** Why the herd refuses this post, or null when it is allowed. */
export function herdPostProblem(
  profile: HerdProfile,
  post: HerdPostDraft,
  author: string,
): string | null {
  if (!profile.aiPosts && isAgentUserId(author)) return 'This herd does not allow AI posts.'
  return herdContentProblem(profile, post)
}

/** The refusal for posting in `room`, or null. Rooms that are not herds never refuse. */
export function herdRoomPostProblem(room: Room, post: HerdPostDraft, author: string) {
  return isHerd(room) ? herdPostProblem(herdProfile(room), post, author) : null
}
