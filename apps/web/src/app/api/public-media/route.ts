import { NextResponse, type NextRequest } from 'next/server'
import { fetchPublicMedia } from '@/lib/server/public-profile'

/** Public profile images for logged-out visitors. Only plain (unencrypted) media exists on public profiles. */
export async function GET(req: NextRequest): Promise<Response> {
  const mxc = req.nextUrl.searchParams.get('mxc') ?? ''
  if (!mxc.startsWith('mxc://'))
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const upstream = await fetchPublicMedia(mxc)
    if (!upstream.ok) return new Response(null, { status: upstream.status === 404 ? 404 : 502 })
    return new Response(upstream.body, {
      status: 200,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'cache-control': 'public, max-age=3600',
      },
    })
  } catch {
    return new Response(null, { status: 502 })
  }
}
