import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { getLinkPreview, memoised } from '@/lib/server/link-preview'
import { createHash } from 'node:crypto'

export const runtime = 'nodejs'
const INPUT = z.object({ url: z.string().trim().url().max(2048) }).strict()
const HEADERS = { 'Cache-Control': 'private, no-store' }

export async function POST(req: NextRequest) {
  try {
    const user = await whoIs(req)
    if (!user)
      return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers: HEADERS })
    if (!req.headers.get('content-type')?.includes('application/json'))
      return NextResponse.json({ error: 'invalid_input' }, { status: 415, headers: HEADERS })
    const raw = await req.text()
    if (raw.length > 4096)
      return NextResponse.json({ error: 'invalid_input' }, { status: 400, headers: HEADERS })
    let input: unknown
    try {
      input = JSON.parse(raw)
    } catch {
      input = null
    }
    const parsed = INPUT.safeParse(input)
    if (!parsed.success)
      return NextResponse.json({ error: 'invalid_input' }, { status: 400, headers: HEADERS })
    const { data, error } = await createAdminClient().rpc('security_rate_limit', {
      p_bucket: createHash('sha256').update(`link-preview:${user}`).digest('hex'),
      p_limit: 60,
      p_seconds: 3600,
    })
    if (error) {
      console.error('Link preview rate limit unavailable')
      return NextResponse.json({ error: 'preview_unavailable' }, { status: 503, headers: HEADERS })
    }
    if (!data)
      return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: HEADERS })
    const url = parsed.data.url
    return NextResponse.json(await memoised('preview', user, url, () => getLinkPreview(url)), {
      headers: HEADERS,
    })
  } catch {
    // Do not log URLs: they can contain private tokens or reveal a private post's subject.
    return NextResponse.json({ error: 'preview_unavailable' }, { status: 422, headers: HEADERS })
  }
}
