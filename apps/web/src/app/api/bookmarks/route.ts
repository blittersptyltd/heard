import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const eventId = z
  .string()
  .regex(/^\$[^\s/]+$/)
  .max(512)
const bookmark = z.object({
  event_id: eventId,
  room_id: z
    .string()
    .regex(/^![^\s/]+$/)
    .max(255),
  author: z
    .string()
    .regex(/^@[^\s/:]+:[^\s/]+$/)
    .max(255),
  herd: z.boolean(),
})

export async function GET(req: NextRequest) {
  const user = await whoIs(req)
  if (!user) return new Response(null, { status: 401 })
  const cursor = req.nextUrl.searchParams.get('after')
  if (cursor && !eventId.safeParse(cursor).success) return new Response(null, { status: 400 })
  let query = createAdminClient()
    .from('post_bookmarks')
    .select('event_id,room_id,author,herd,saved_at')
    .eq('user_id', user)
    .order('event_id')
    .limit(200)
  if (cursor) query = query.gt('event_id', cursor)
  const { data, error } = await query
  if (error) return new Response(null, { status: 503 })
  return Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function PUT(req: NextRequest) {
  const user = await whoIs(req)
  if (!user) return new Response(null, { status: 401 })
  const input = bookmark.safeParse(await req.json().catch(() => null))
  if (!input.success) return new Response(null, { status: 400 })
  const { error } = await createAdminClient()
    .from('post_bookmarks')
    .upsert(
      { user_id: user, ...input.data },
      { onConflict: 'user_id,event_id', ignoreDuplicates: true },
    )
  return new Response(null, { status: error ? 503 : 204 })
}

export async function DELETE(req: NextRequest) {
  const user = await whoIs(req)
  if (!user) return new Response(null, { status: 401 })
  const input = eventId.safeParse(req.nextUrl.searchParams.get('event'))
  if (!input.success) return new Response(null, { status: 400 })
  const { error } = await createAdminClient()
    .from('post_bookmarks')
    .delete()
    .eq('user_id', user)
    .eq('event_id', input.data)
  return new Response(null, { status: error ? 503 : 204 })
}
