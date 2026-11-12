import { serverEnv } from '@/lib/server/env'
import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
import { beginLivenLink, LIVEN_BROWSER_COOKIE } from '@/lib/server/liven-link-flow'
import { LivenProfileAccessError } from '@/lib/server/liven-profile-client'

export async function POST(req: NextRequest) {
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404 })
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
    if (!req.headers.get('content-type')?.startsWith('application/json'))
      return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
    const text = await req.text()
    if (text.length > 4096) return NextResponse.json({ error: 'invalid_input' }, { status: 413 })
    const result = await beginLivenLink(deps, actor, JSON.parse(text))
    const response = NextResponse.json(
      {
        authorizationUrl: result.authorizationUrl,
        ...(result.setupResource ? { setupResource: result.setupResource } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
    response.cookies.set(LIVEN_BROWSER_COOKIE, result.browser, {
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 600,
    })
    return response
  } catch (error) {
    if (error instanceof LivenProfileAccessError)
      return NextResponse.json(
        { error: 'liven_access_denied' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } },
      )
    return NextResponse.json(
      { error: 'Could not start profile linking.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    )
  }
}

export async function GET(req: NextRequest) {
  const enabled = serverEnv().LIVEN_PROFILE_LINK_ENABLED === 'true'
  const headers = { 'Cache-Control': 'no-store' }
  if (!enabled) return NextResponse.json({ enabled: false }, { headers })
  try {
    const actor = await whoIs(req)
    const deps = realLivenLinkDeps()
    const target = req.nextUrl.searchParams.get('target') ?? actor
    if (!actor || !target || !deps || !(await deps.canControl(actor, target)))
      return NextResponse.json({ enabled: false }, { headers })
    const active = await deps.store.active(actor, target)
    return NextResponse.json(
      {
        enabled: true,
        active: active
          ? {
              intentId: active.id,
              status: active.status,
              editUrl: new URL('/#characters', deps.issuer).href,
            }
          : null,
      },
      { headers },
    )
  } catch {
    return NextResponse.json({ error: 'Could not check linked profile' }, { status: 503, headers })
  }
}
