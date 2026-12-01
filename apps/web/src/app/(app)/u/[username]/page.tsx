import { Suspense } from 'react'
import SignedInProfile from './signed-in-profile'
import { ProfileAudience } from './profile-audience'
import { loadVisitorProfile, VisitorProfile } from '@/components/visitor-profile'

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }) {
  const { actorUrl } = await import('@/lib/server/activitypub/actors')
  const { username } = await params
  return { alternates: { types: { 'application/activity+json': actorUrl(username) } } }
}

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>
  searchParams: Promise<{ post?: string | string[] }>
}) {
  const { username } = await params
  const { post } = await searchParams
  const profile = await loadVisitorProfile(username, post).catch(() => null)
  const linked = profile?.posts.find(
    (item) => item.eventId === post || (typeof post === 'string' && item.originalId === post),
  )
  return (
    <Suspense>
      <ProfileAudience
        member={
          <SignedInProfile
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
