import { securityResponse } from '@/lib/server/settings-confirmation'
import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { openIdConfiguration } from '@/lib/server/openid-config'
import { serverEnv } from '@/lib/server/env'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'
import { isAgentUserId } from '@/lib/server/agent-ids'
import { isOperator } from '@/lib/server/operator'
import {
  beginOpenIdChallenge,
  completeOpenIdChallenge,
  FACTOR,
  SecurityError,
  securityUser,
} from '@/lib/server/security'
import { securityDeps } from '@/lib/server/security-deps'
import { encryptSecret, decryptSecret } from '@/lib/server/secrets'
import { equalSecret } from '@/lib/server/security-crypto'

const STATE = '__Host-heard-openid-state'
const PENDING = '__Host-heard-openid-pending'
const cookie = { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' }
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const options = z
  .object({ action: z.enum(['status', 'sms', 'finish']), factor: FACTOR.optional() })
  .strict()
const sessionSchema = z.object({
  user_id: z.string(),
  device_id: z.string().min(1),
  access_token: z.string().min(1),
})
type Route = { params: Promise<{ step: string }> }

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers })
}

function redirect(url: URL) {
  return new NextResponse(null, { status: 303, headers: { ...headers, Location: url.href } })
}

export async function GET(req: NextRequest, ctx: Route) {
  const config = openIdConfiguration()
  if (!config || (await ctx.params).step !== 'callback')
    return json({ error: 'OpenID sign-in is unavailable.' }, 404)
  const result = redirect(new URL('/login/openid', config.origin))
  result.cookies.set(STATE, '', { ...cookie, maxAge: 0 })
  result.cookies.set(PENDING, '', { ...cookie, maxAge: 0 })
  const params = req.nextUrl.searchParams
  const state = params.get('state') ?? ''
  const token = params.get('loginToken')
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(state) ||
    !equalSecret(state, req.cookies.get(STATE)?.value ?? '') ||
    params.getAll('state').length !== 1 ||
    params.getAll('loginToken').length !== 1 ||
    !token ||
    token.length > 4096
  )
    return result
  const deps = securityDeps()
  let session: z.infer<typeof sessionSchema> | undefined
  try {
    // Only the server may redeem this single-use Matrix login token. A new device
    // never inherits another browser's crypto identity.
    const response = await matrixServerFetch('/_matrix/client/v3/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'm.login.token',
        token,
        initial_device_display_name: 'Heard web',
      }),
    })
    if (!response.ok) return result
    session = sessionSchema.parse(await response.json())
    const user = securityUser(session.user_id, deps.serverName)
    if (
      user !== session.user_id ||
      isAgentUserId(user) ||
      user === serverEnv().HOMESERVER_SERVICE_USER ||
      ['admin', 'service', 'conduit', 'tuwunel'].includes(user.slice(1).split(':')[0]!) ||
      isOperator(user, serverEnv().OPERATOR_USER_IDS)
    )
      throw new Error('Account requires local sign-in')
    const pending = await beginOpenIdChallenge(deps, user, session)
    const value = encryptSecret(JSON.stringify({ ...pending, user, purpose: 'openid_login' }))
    result.cookies.set(PENDING, value, { ...cookie, maxAge: 300 })
  } catch {
    if (session) await deps.logout(session.access_token).catch(() => undefined)
  }
  return result
}

export async function POST(req: NextRequest, ctx: Route) {
  const config = openIdConfiguration()
  if (!config) return json({ error: 'OpenID sign-in is unavailable.' }, 404)
  if (req.headers.get('origin') !== config.origin)
    return json({ error: 'Sign in from this Heard instance.' }, 403)
  const { step } = await ctx.params
  if (step === 'start') {
    const state = randomBytes(32).toString('base64url')
    const callback = new URL('/api/auth/openid/callback', config.origin)
    callback.searchParams.set('state', state)
    const target = new URL(
      '/_matrix/client/v3/login/sso/redirect/' + config.provider,
      config.matrix,
    )
    target.searchParams.set('redirectUrl', callback.href)
    const result = redirect(target)
    result.cookies.set(STATE, state, { ...cookie, maxAge: 600 })
    result.cookies.set(PENDING, '', { ...cookie, maxAge: 0 })
    return result
  }
  if (step !== 'session') return json({ error: 'Unknown operation.' }, 404)
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json')
    return json({ error: 'JSON is required.' }, 415)
  const body = options.safeParse(await req.json().catch(() => null))
  if (!body.success) return json({ error: 'Invalid sign-in request.' }, 400)
  let pending
  try {
    pending = z
      .object({
        purpose: z.literal('openid_login'),
        id: z.string().uuid(),
        secret: z.string().length(43),
        user: z.string(),
      })
      .parse(JSON.parse(decryptSecret(req.cookies.get(PENDING)?.value ?? '')))
  } catch {
    return json({ error: 'OpenID sign-in did not complete. Return to login and try again.' }, 401)
  }
  try {
    if (isOperator(pending.user, serverEnv().OPERATOR_USER_IDS))
      return json({ error: 'Use local operator sign-in.' }, 403)
    const data = await completeOpenIdChallenge(
      securityDeps(),
      pending,
      body.data.action,
      body.data.factor,
    )
    if (body.data.action !== 'finish') return json(data)
    const result = securityResponse(data)
    result.headers.set('Referrer-Policy', 'no-referrer')
    result.cookies.set(PENDING, '', { ...cookie, maxAge: 0 })
    return result
  } catch (err) {
    return err instanceof SecurityError
      ? json({ error: err.message, methods: err.methods }, err.status)
      : json({ error: 'Could not finish sign-in.' }, 503)
  }
}
