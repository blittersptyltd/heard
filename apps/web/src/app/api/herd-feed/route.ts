import { visiblePosts } from '@/lib/server/automation'
import { herdRoomIdSchema } from '@heard/core/herd-content'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { matrixGet } from '@/lib/server/public-profile'
import { cachedHerdFeed, loadPublicHerdPosts, type HerdFeedDeps } from '@/lib/server/herd-feed'

function deps(): HerdFeedDeps {
  const db = createAdminClient()
  return {
    async listedHerds(limit) {
      const { data, error } = await db
        .from('group_directory')
        .select('room_id, name')
        .eq('listed', true)
        .order('name')
        .order('room_id')
        .limit(limit)
      if (error) throw new Error('Could not load communities.')
      return (data ?? []).map((row) => ({ roomId: String(row.room_id), name: String(row.name) }))
    },
    get: (path) => matrixGet(path),
    now: () => Date.now(),
  }
}

const inputSchema = z.object({
  roomId: herdRoomIdSchema.optional(),
})

/**
 * Public community posts with like and comment counts, for signed-in people. Without roomId: every
 * listed public community (cached). With roomId: one listed public community, for people who have not joined.
 * Encrypted and private communities are never returned; members read those on their own device.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = inputSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!input.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  // The server keeps the shared cache; browsers always ask, so a new post shows within CACHE_MS.
  const headers = { 'Cache-Control': 'private, no-store' }
  try {
    const d = deps()
    const { roomId } = input.data
    if (!roomId)
      return NextResponse.json({ posts: await visiblePosts(await cachedHerdFeed(d)) }, { headers })
    const { data, error } = await createAdminClient()
      .from('group_directory')
      .select('room_id, name')
      .eq('room_id', roomId)
      .eq('listed', true)
      .maybeSingle()
    if (error) throw new Error('Could not read community.')
    const posts = data ? await loadPublicHerdPosts(d, { roomId, name: String(data.name) }) : null
    return NextResponse.json(
      { posts: await visiblePosts(posts ?? []), public: posts !== null },
      { headers },
    )
  } catch {
    return NextResponse.json({ error: 'Could not load community posts.' }, { status: 503 })
  }
}
