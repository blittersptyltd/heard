import { z } from 'zod'
import { NextResponse, type NextRequest } from 'next/server'
import { fetchPublicMedia } from '@/lib/server/public-profile'

/** Public profile images for logged-out visitors. Only plain (unencrypted) media exists on public profiles. */
export async function GET(req: NextRequest): Promise<Response> {
  const mxc = req.nextUrl.searchParams.get('mxc') ?? ''
  if (!mxc.startsWith('mxc://'))
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const range = req.headers.get('range')
    if (
      range &&
      !z
        .string()
        .regex(/^bytes=(?:\d+-\d*|-\d+)$/)
        .safeParse(range).success
    )
      return new Response(null, { status: 416 })
    const upstream = await fetchPublicMedia(
      mxc,
      range ?? undefined,
      req.nextUrl.searchParams.get('preview') === 'mobile',
    )
    if (!upstream.ok) return new Response(null, { status: upstream.status === 404 ? 404 : 502 })
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        ...(upstream.headers.get('content-range')
          ? { 'content-range': upstream.headers.get('content-range')! }
          : {}),
        ...(upstream.headers.get('content-length')
          ? { 'content-length': upstream.headers.get('content-length')! }
          : {}),
        ...(upstream.headers.get('accept-ranges')
          ? { 'accept-ranges': upstream.headers.get('accept-ranges')! }
          : {}),
        'cache-control': 'public, max-age=3600',
      },
    })
  } catch {
    return new Response(null, { status: 502 })
  }
}
