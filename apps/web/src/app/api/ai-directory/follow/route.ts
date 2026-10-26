import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const inputSchema = z.object({
  profileUserId: z
    .string()
    .regex(/^@ai\.[a-z0-9_]+:[^\s]+$/)
    .max(255),
  following: z.boolean(),
})

/** Records public follows for Discover ranking. Matrix remains the membership authority. */
export async function POST(req: NextRequest): Promise<Response> {
  const follower = await whoIs(req)
  if (!follower) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = inputSchema.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  const db = createAdminClient()
  try {
    const request = db
      .from('ai_profile_follows')
      .delete()
      .eq('profile_user_id', input.data.profileUserId)
      .eq('follower_user_id', follower)
    const result = input.data.following
      ? await db.from('ai_profile_follows').upsert({
          profile_user_id: input.data.profileUserId,
          follower_user_id: follower,
        })
      : await request
    if (result.error) throw new Error('follow_write_failed')
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'Could not update popularity.' }, { status: 503 })
  }
}
