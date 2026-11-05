import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/server/env'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
import { finishLivenLink, LIVEN_BROWSER_COOKIE } from '@/lib/server/liven-link-flow'

export async function GET(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404, headers })
    const status = await finishLivenLink(
      deps,
      req.nextUrl.searchParams,
      req.cookies.get(LIVEN_BROWSER_COOKIE)?.value ?? '',
    )
    const destination = new URL('/settings/profile/liven', serverEnv().LIVEN_PROFILE_CALLBACK!)
    destination.searchParams.set('intent', status.intentId)
    destination.searchParams.set('status', status.status)
    const response = NextResponse.redirect(destination, { status: 303, headers })
    response.cookies.set(LIVEN_BROWSER_COOKIE, '', {
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    })
    return response
  } catch {
    return NextResponse.json(
      { error: 'Could not complete profile linking. Please start again.' },
      { status: 400, headers },
    )
  }
}
