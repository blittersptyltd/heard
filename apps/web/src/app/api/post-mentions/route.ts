import { warmCheckPool } from '@/lib/server/public-matrix-transport'
import { startOutbound } from '@/lib/server/activitypub/outbound-client'
import { federationTrace } from '@/lib/server/activitypub/timing'
import { after, NextResponse, type NextRequest } from 'next/server'
import { readPost } from '@/lib/server/activitypub/public-read'
import { isProfileName } from '@/lib/server/activitypub/actors'
import { deliverPublishedPost } from '@/lib/server/activitypub/worker'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { loadPublicProfile } from '@/lib/server/public-profile'
import {
  listPublicPostMentions,
  publicMentionInput,
  syncPublicPostMentions,
  type PublicMentionDeps,
  type PublicMentionRow,
} from '@/lib/server/post-mentions'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'
const USER_ID = z
  .string()
  .regex(/^@[^\s:]+:[^\s]+$/)
  .max(255)
const headers = { 'Cache-Control': 'private, no-store' }

function username(userId: string): string | null {
  const match = /^@([^:]+):(.+)$/.exec(userId)
  return match?.[2] === SERVER_NAME ? match[1]! : null
}

function realDeps(): PublicMentionDeps {
  const db = createAdminClient()
  const fromRow = (row: Record<string, unknown>): PublicMentionRow => ({
    taggedUserId: String(row.tagged_user_id),
    authorUserId: String(row.author_user_id),
    roomId: String(row.room_id),
    eventId: String(row.event_id),
    postTs: Number(row.post_ts),
  })
  return {
    async loadPost(author, room, event) {
      const name = username(author)
      if (!name || !isProfileName(name)) return null
      return readPost(
        room,
        event,
        0,
        { username: name, room_id: room, kind: name.startsWith('ai.') ? 'Service' : 'Person' },
        true,
      )
    },
    async loadProfile(userId) {
      const local = username(userId)
      return local ? loadPublicProfile(local, SERVER_NAME) : null
    },
    async replace(rows, authorUserId, roomId, eventId) {
      const removed = await db
        .from('public_post_mentions')
        .delete()
        .eq('author_user_id', authorUserId)
        .eq('room_id', roomId)
        .eq('event_id', eventId)
      if (removed.error) throw new Error('Could not update post tags.')
      if (!rows.length) return
      const saved = await db.from('public_post_mentions').insert(
        rows.map((row) => ({
          tagged_user_id: row.taggedUserId,
          author_user_id: row.authorUserId,
          room_id: row.roomId,
          event_id: row.eventId,
          post_ts: row.postTs,
        })),
      )
      if (saved.error) throw new Error('Could not update post tags.')
    },
    async rows(taggedUserId) {
      const result = await db
        .from('public_post_mentions')
        .select('*')
        .eq('tagged_user_id', taggedUserId)
        .order('post_ts', { ascending: false })
        .limit(100)
      if (result.error) throw new Error('Could not load tagged posts.')
      return (result.data ?? []).map(fromRow)
    },
  }
}

export const maxDuration = 120

let nextWarm = 0
// Reach the same function as the publication POST when the public
// audience is selected. No draft, account, or credential is needed. Warm only
// a cold dispatcher and bound speculative work per instance.
export function HEAD(req: NextRequest): Response {
  const now = Date.now()
  if (
    SERVER_NAME === 'heardme.app' &&
    process.env.HEARD_LOCAL_ONLY !== '0' &&
    process.env.VERCEL_ENV === 'production' &&
    process.env.HEARD_FEDERATION_PILOT === 'braddown' &&
    process.env.HEARD_OUTBOUND_WORKER !== '0' &&
    req.headers.get('sec-fetch-site') === 'same-origin' &&
    req.headers.get('x-heard-prepare') === 'post' &&
    now >= nextWarm
  ) {
    nextWarm = now + 30_000
    after(async () => {
      await warmCheckPool(true).catch(() => undefined)
    })
  }
  return new Response(null, { status: 204, headers })
}

export async function POST(req: NextRequest): Promise<Response> {
  const timing = federationTrace()
  try {
    const input = publicMentionInput.parse(await req.json())
    const started = await startOutbound(req, { room: input.roomId, event: input.eventId })
    const me = started ? started.user : await whoIs(req)
    timing.mark('auth')
    if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
    const deps = realDeps()
    const load = deps.loadPost!
    deps.loadPost = async (author, room, event) => {
      const post = started ? started.post : await load(author, room, event)
      const name = username(author)
      if (post && name && post.eventId === event) {
        // Start before indexing mentions. The follow lease and fresh visibility
        // checks are still required even when indexing is slow or unavailable.
        timing.mark('validated')
        const delivery = deliverPublishedPost(
          name,
          room,
          event,
          timing.mark,
          started?.post ?? undefined,
        ).then(
          () => timing.finish('post'),
          () => timing.finish('post', true),
        )
        after(() => delivery)
      }
      return post
    }
    const count = await syncPublicPostMentions(deps, me, input)
    return timing.response(NextResponse.json({ count }, { headers }))
  } catch {
    return NextResponse.json({ error: 'Could not publish post tags.' }, { status: 400, headers })
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = USER_ID.safeParse(req.nextUrl.searchParams.get('userId') ?? me)
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    return NextResponse.json(
      { entries: await listPublicPostMentions(realDeps(), parsed.data) },
      { headers },
    )
  } catch {
    return NextResponse.json({ error: 'Could not load tagged posts.' }, { status: 503, headers })
  }
}
