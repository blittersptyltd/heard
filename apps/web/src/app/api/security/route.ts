import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { serverEnv } from '@/lib/server/env'
import { securityAction, securitySummary, SecurityError } from '@/lib/server/security'
import { securityDeps } from '@/lib/server/security-deps'
import { CONFIRMATION_COOKIE, securityResponse } from '@/lib/server/settings-confirmation'
const HEADERS = { 'Cache-Control': 'no-store' }
async function handle(req: NextRequest, mutate: boolean) {
  try {
    const env = serverEnv()
    if (env.AUTH_SECURITY_ENABLED !== 'true' || !env.AUTH_GATEWAY_KEY)
      throw new SecurityError(503, 'Account security is not enabled yet.')
    const me = await whoIs(req)
    if (!me) throw new SecurityError(401, 'Please sign in.')
    const browser = {
      token: req.headers.get('authorization')!.slice(7).trim(),
      cookie: req.cookies.get(CONFIRMATION_COOKIE)?.value,
    }
    if (!mutate)
      return NextResponse.json(await securitySummary(securityDeps(), me, browser), {
        headers: HEADERS,
      })
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new SecurityError(415, 'JSON is required.')
    const raw = await req.text()
    if (raw.length > 8192) throw new SecurityError(413, 'Request too large.')
    let data: unknown
    try {
      data = JSON.parse(raw)
    } catch {
      throw new SecurityError(400, 'Invalid request.')
    }
    return securityResponse(
      await securityAction(
        securityDeps(),
        data,
        req.headers.get('x-real-ip') ?? 'unknown',
        me,
        browser,
      ),
    )
  } catch (error) {
    if (error instanceof SecurityError)
      return NextResponse.json({ error: error.message }, { status: error.status, headers: HEADERS })
    console.error('Account security operation failed', { kind: 'service_error' })
    return NextResponse.json(
      { error: 'Could not update security settings. Try again shortly.' },
      { status: 503, headers: HEADERS },
    )
  }
}
export async function GET(req: NextRequest) {
  return handle(req, false)
}
export async function POST(req: NextRequest) {
  return handle(req, true)
}
