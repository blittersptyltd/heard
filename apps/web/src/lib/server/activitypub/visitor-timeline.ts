import 'server-only'
import {
  type matrixGet,
  type PublicEvent,
  type PublicProfile,
  loadProfileAvatar,
  profileMessages,
  publicAuthorIdentity,
  publicDisplayName,
  resolvePublicPosts,
} from '../public-profile'
import { readProfileActor, resolveProfileRoom, type ActorRoom } from './actors'
import { historicallyPublic } from './source'
import { domain, username as pilotUsername } from './protocol'

type Reader = typeof matrixGet
const firstPage = 4

async function checkedPosts(posts: PublicProfile['posts'], scope: ActorRoom, read?: Reader) {
  const base = '/_matrix/client/v3/rooms/' + encodeURIComponent(scope.room_id)
  const checked: PublicProfile['posts'] = []
  // Bound the load on the private homeserver even for a full history page.
  for (let i = 0; i < posts.length; i += firstPage) {
    const batch = posts.slice(i, i + firstPage)
    const allowed = await Promise.all(
      batch.map((post) => historicallyPublic(base, post.eventId, scope, read)),
    )
    checked.push(...batch.filter((_, index) => allowed[index]))
  }
  return checked
}

export type Timeline = PublicProfile & { more?: () => Promise<PublicProfile['posts']> }

// A worker receives only a username and, for older posts, a public cursor.
// Resolve the alias and verify the current room again on every request.
export async function loadTimeline(
  username: string,
  page: 'first' | 'all' | { after: string },
  read?: Reader,
) {
  const scope = await resolveProfileRoom(username, read)
  if (!scope) return null
  const userId = '@' + username + ':' + domain
  const [found, events, avatarUrl] = await Promise.all([
    readProfileActor(scope, read),
    profileMessages(scope.room_id, userId, read).then(async (response) =>
      response.ok ? ((await response.json()) as { chunk: PublicEvent[] }).chunk : null,
    ),
    username === pilotUsername ? loadProfileAvatar(userId, read).catch(() => null) : null,
  ])
  if (!found || !events) return null
  const candidates = resolvePublicPosts(events, userId)
  const offset =
    typeof page === 'object' ? candidates.findIndex((p) => p.eventId === page.after) + 1 : 0
  if (typeof page === 'object' && !offset) return null
  const limit = page === 'first' ? firstPage : candidates.length
  const [first, displayName] = await Promise.all([
    checkedPosts(candidates.slice(offset, limit), scope, read),
    publicDisplayName(userId, found.profile.displayName, (id) => publicAuthorIdentity(id, read)),
  ])
  const rest = candidates.slice(limit)
  const profile: Timeline = {
    ...found.profile,
    displayName,
    avatarUrl: avatarUrl ?? found.profile.avatarUrl,
    posts: first.length || !rest.length ? first : await checkedPosts(rest, scope, read),
    more: first.length && rest.length ? () => checkedPosts(rest, scope, read) : undefined,
  }
  return { scope, profile }
}
