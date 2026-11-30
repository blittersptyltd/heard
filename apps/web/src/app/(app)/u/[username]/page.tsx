import { Suspense } from 'react'
import SignedInProfile from './signed-in-profile'
import { ProfileAudience } from './profile-audience'
import { loadVisitorProfile, VisitorProfile } from '@/components/visitor-profile'
import { username as pilotUsername } from '@/lib/server/activitypub/protocol'

export default async function ProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ username: string }>
  searchParams: Promise<{ post?: string | string[] }>
}) {
  const { username } = await params
  if (username !== pilotUsername) return <SignedInProfile />
  const { post } = await searchParams
  const profile = await loadVisitorProfile(username, post).catch(() => null)
  const linked = profile?.posts.find((item) => item.eventId === post)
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
