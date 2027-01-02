import { cache, Suspense } from 'react'
import { ProfileAudience } from '../../u/[username]/profile-audience'
import { VisitorProfile } from '@/components/visitor-profile'
import { discoverActor, herdHandle, discoveryMetadata } from '@/lib/server/activitypub/actors'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { publicPhoto } from '@/lib/server/activitypub/source'
import { matrixGet } from '@/lib/server/public-profile'
import { domain } from '@/lib/server/activitypub/protocol'
import MemberHerd from './member-herd'
import HerdLoading from './loading'

type Route = {
  params: Promise<{ roomId: string }>
  searchParams: Promise<{ post?: string | string[] }>
}
const loadHerd = cache(publicHerd)
export async function generateMetadata({ params, searchParams }: Route) {
  const room = decodeURIComponent((await params).roomId)
  const { post } = await searchParams
  const profile =
    typeof post === 'string' && post ? await loadHerd(room, post).catch(() => null) : null
  return discoveryMetadata(herdHandle(room), post, profile?.posts)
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
  const ids = [
    ...new Set([...(requested ? [requested] : []), ...page.chunk.map((e) => e.event_id)]),
  ]
  // Keep the permalink first and bound concurrent Matrix reads. Each post
  // still goes through the full room, history and author visibility checks.
  const posts = []
  const batchSize = 3
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = await Promise.all(
      ids.slice(i, i + batchSize).map((id) => publicPhoto(room, id, 0, found.actor)),
    )
    for (const post of batch) if (post) posts.push(post)
  }
  return { ...found.profile, userId: '@' + found.actor.username + ':' + domain, posts }
}

async function VisitorHerd({ room, post }: { room: string; post?: string }) {
  const profile = await loadHerd(room, post).catch(() => null)
  return profile ? (
    <VisitorProfile profile={profile} username={herdHandle(room)} cards herd />
  ) : (
    <main className="mx-auto max-w-md p-8">
      <h1>Community</h1>
      <a href="/login" className="underline">
        Log in to Heard
      </a>
    </main>
  )
}

export default async function HerdPage({ params, searchParams }: Route) {
  const room = decodeURIComponent((await params).roomId)
  const { post } = await searchParams
  // On client navigation a member can open the synced room immediately.
  // Only the visitor view depends on the public timeline.
  return (
    <Suspense fallback={<HerdLoading />}>
      <ProfileAudience member={<MemberHerd key={room} />}>
        <VisitorHerd room={room} post={typeof post === 'string' ? post : undefined} />
      </ProfileAudience>
    </Suspense>
  )
}
