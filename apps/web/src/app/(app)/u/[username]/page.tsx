import { visiblePosts } from '@/lib/server/automation'
import { cache, Suspense } from 'react'
import { headers } from 'next/headers'
import ProfileLoading from './loading'
import SignedInProfile from './signed-in-profile'
import { ProfileAudience } from './profile-audience'
import { loadVisitorProfile, VisitorProfile } from '@/components/visitor-profile'
import { discoveryMetadata, discoverActor } from '@/lib/server/activitypub/actors'
import { publicPhoto } from '@/lib/server/activitypub/source'

// A remote status lookup only needs the linked public post. Avoid reading and
// checking the rest of the timeline before the resolver can fetch the Note.
const publicProfile = cache(async (name: string, post?: string | string[]) => {
  if (
    typeof post === 'string' &&
    /^\$[\w-]{1,255}$/.test(post) &&
    /application\/(activity\+json|ld\+json)/i.test((await headers()).get('accept') ?? '')
  ) {
    const found = await discoverActor(name)
    if (!found || found.actor.kind === 'Group') return null
    const linked = await publicPhoto(found.actor.room_id, post, 0, found.actor)
    if (linked) return { ...found.profile, posts: await visiblePosts([linked]) }
    // A moved post may require the original permalink's audience pointer.
  }
  return loadVisitorProfile(name, post)
})
type Route = {
  params: Promise<{ username: string }>
  searchParams: Promise<{ post?: string | string[] }>
}

export async function generateMetadata({ params, searchParams }: Route) {
  const { username } = await params
  const { post } = await searchParams
  const profile =
    typeof post === 'string' && post ? await publicProfile(username, post).catch(() => null) : null
  return discoveryMetadata(username, post, profile?.posts)
}

async function PublicTimeline({ username }: { username: string }) {
  const profile = await publicProfile(username).catch(() => null)
  return <VisitorProfile profile={profile} username={username} cards />
}

export default async function ProfilePage({ params, searchParams }: Route) {
  const { username } = await params
  const { post } = await searchParams
  // A member can start from their local rooms while the server checks the
  // visitor timeline. Permalinks still resolve their exact post for both views.
  if (!post) {
    return (
      <Suspense fallback={<ProfileLoading />}>
        <ProfileAudience member={<SignedInProfile key={username} />}>
          <PublicTimeline username={username} />
        </ProfileAudience>
      </Suspense>
    )
  }
  const profile = await publicProfile(username, post).catch(() => null)
  const linked = profile?.posts.find(
    (item) => item.eventId === post || (typeof post === 'string' && item.originalId === post),
  )
  return (
    <Suspense fallback={<ProfileLoading />}>
      <ProfileAudience
        member={
          <SignedInProfile
            key={username}
            linkedProfile={
              linked && profile
                ? {
                    userId: profile.userId,
                    roomId: profile.roomId,
                    posts: [linked],
                  }
                : undefined
            }
          />
        }
      >
        <VisitorProfile profile={profile} username={username} cards />
      </ProfileAudience>
    </Suspense>
  )
}
