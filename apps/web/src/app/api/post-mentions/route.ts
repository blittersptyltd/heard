import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { loadPublicProfile } from '@/lib/server/public-profile'
import {
  listPublicPostMentions,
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

export async function POST(req: NextRequest): Promise<Response> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const count = await syncPublicPostMentions(realDeps(), me, await req.json())
    return NextResponse.json({ count }, { headers })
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
