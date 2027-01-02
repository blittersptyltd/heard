import { visiblePosts } from '@/lib/server/automation'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { discoverActor } from '@/lib/server/activitypub/actors'
import { loadPublicProfile } from '@/lib/server/public-profile'

const SERVER_NAME = process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'
const inputSchema = z.object({
  username: z.string().regex(/^(?:ai\.)?[a-z0-9_]{3,32}$/),
})

/** Public profile data for signed-in profile previews. The room is public and unencrypted. */
export async function GET(req: NextRequest): Promise<Response> {
  const input = inputSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!input.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })

  try {
    if (req.nextUrl.searchParams.get('type') === '1') {
      const found = await discoverActor(input.data.username, undefined, true)
      return NextResponse.json(
        { accountType: found?.profile.accountType ?? null },
        { headers: { 'Cache-Control': 'public, max-age=60' } },
      )
    }
    const profile = await loadPublicProfile(input.data.username, SERVER_NAME)
    if (!profile) return NextResponse.json({ profile: null }, { status: 404 })
    return NextResponse.json(
      { profile: { ...profile, posts: await visiblePosts(profile.posts) } },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return NextResponse.json({ error: 'Could not load public profile.' }, { status: 503 })
  }
}
