import { NextResponse, type NextRequest } from 'next/server'
import { serverEnv } from '@/lib/server/env'
import { securityAction, SecurityError } from '@/lib/server/security'
import { securityDeps } from '@/lib/server/security-deps'
import { securityResponse } from '@/lib/server/settings-confirmation'
import { equalSecret } from '@/lib/server/security-crypto'

export async function POST(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' }
  try {
    const env = serverEnv()
    const trusted =
      !!env.AUTH_GATEWAY_KEY &&
      equalSecret(req.headers.get('x-heard-gateway-key') ?? '', env.AUTH_GATEWAY_KEY)
    if (!env.AUTH_GATEWAY_KEY || (env.AUTH_SECURITY_ENABLED !== 'true' && !trusted))
      return NextResponse.json(
        { error: 'Account security is not enabled yet.' },
        { status: 503, headers },
      )
    if (!req.headers.get('content-type')?.includes('application/json'))
      return NextResponse.json({ error: 'JSON is required.' }, { status: 415, headers })
    const raw = await req.text()
    if (raw.length > 8192)
      return NextResponse.json({ error: 'Request too large.' }, { status: 413, headers })
    let data: unknown
    try {
      data = JSON.parse(raw)
    } catch {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400, headers })
    }
    // During gateway cutover only native password login is available to the gateway.
    if (
      env.AUTH_SECURITY_ENABLED !== 'true' &&
      (!data || typeof data !== 'object' || !('action' in data) || data.action !== 'login')
    )
      return NextResponse.json(
        { error: 'Account security is not enabled yet.' },
        { status: 503, headers },
      )
    const ip = trusted
      ? (req.headers.get('x-heard-client-ip') ?? 'gateway')
      : (req.headers.get('x-real-ip') ?? 'unknown')
    // This endpoint deliberately has no bearer authority; settings use /api/security.
    const result = await securityAction(securityDeps(), data, ip)
    return securityResponse(result)
  } catch (error) {
    if (error instanceof SecurityError)
      return NextResponse.json(
        { error: error.message, ...(error.methods ? { methods: error.methods } : {}) },
        { status: error.status, headers },
      )
    console.error('Authentication operation failed', { kind: 'service_error' })
    return NextResponse.json(
      { error: 'Could not complete the request. Try again shortly.' },
      { status: 503, headers },
    )
  }
}

export async function GET() {
  const env = serverEnv()
  return NextResponse.json(
    { enabled: env.AUTH_SECURITY_ENABLED === 'true' && !!env.AUTH_GATEWAY_KEY },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
