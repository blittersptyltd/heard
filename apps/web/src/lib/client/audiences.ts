import { getPublicProfileRoom, isProfilePublic, type HeardClient } from '@heard/core'
import type { Audience } from '@/components/post-composer'

/** Where this person can post: connections always, everyone when the profile is public. */
export function ownAudiences(heard: HeardClient): Audience[] {
  const out: Audience[] = []
  if (heard.profileRoomId) out.push({ label: 'Connections', roomId: heard.profileRoomId })
  const pub = getPublicProfileRoom(heard.matrix)
  if (pub && isProfilePublic(heard.matrix)) out.push({ label: 'Everyone', roomId: pub.roomId })
  return out
}
