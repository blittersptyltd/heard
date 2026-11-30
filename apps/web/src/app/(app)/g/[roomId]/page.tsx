import { Suspense } from 'react'
import { ProfileAudience } from '../../u/[username]/profile-audience'
import { VisitorProfile } from '@/components/visitor-profile'
import { discoverActor, herdHandle, actorUrl } from '@/lib/server/activitypub/actors'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { publicPhoto } from '@/lib/server/activitypub/source'
import { matrixGet } from '@/lib/server/public-profile'
import { domain } from '@/lib/server/activitypub/protocol'
import MemberHerd from './member-herd'

type Route = { params: Promise<{ roomId: string }>; searchParams: Promise<{ post?: string }> }
export async function generateMetadata({ params }: Route) {
  const handle = herdHandle(decodeURIComponent((await params).roomId))
  return { alternates: { types: { 'application/activity+json': actorUrl(handle) } } }
}

async function publicHerd(room: string, requested?: string) {
  if (!federationEnabled() || !room.startsWith('!') || room.length > 255) return null
  const found = await discoverActor(herdHandle(room))
  if (!found || found.actor.room_id !== room) return null
  const query = new URLSearchParams({
    dir: 'b',
    limit: '12',
    filter: JSON.stringify({ types: ['au.heard.post'] }),
  })
  const messages = await matrixGet(
    '/_matrix/client/v3/rooms/' + encodeURIComponent(room) + '/messages?' + query,
  )
  if (!messages.ok) return null
  const page = (await messages.json()) as { chunk: { event_id: string }[] }
  const ids = new Set([...(requested ? [requested] : []), ...page.chunk.map((e) => e.event_id)])
  const posts = []
  for (const id of ids) {
    const post = await publicPhoto(room, id, 0, found.actor)
    if (post) posts.push(post)
  }
  return { ...found.profile, userId: '@' + found.actor.username + ':' + domain, posts }
}

export default async function HerdPage({ params, searchParams }: Route) {
  const room = decodeURIComponent((await params).roomId)
  const profile = await publicHerd(room, (await searchParams).post).catch(() => null)
  return (
    <Suspense>
      <ProfileAudience member={<MemberHerd />}>
        {profile ? (
          <VisitorProfile profile={profile} username={herdHandle(room)} cards herd />
        ) : (
          <main className="mx-auto max-w-md p-8">
            <h1>Herd</h1>
            <a href="/login" className="underline">
              Log in to Heard
            </a>
          </main>
        )}
      </ProfileAudience>
    </Suspense>
  )
}
