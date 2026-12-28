import { NextResponse, type NextRequest } from 'next/server'
import * as oidc from 'openid-client'
import { z } from 'zod'
import {
  cookieOptions,
  FLOW,
  SESSION,
  identitySchema,
  lookupOwner,
  operatorSso,
  ownerSettings,
  localOwnerSettings,
  seal,
  unseal,
} from '@/lib/server/operator-sso'

const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' }
const flowSchema = z.object({ state: z.string(), nonce: z.string(), verifier: z.string() })
type Context = { params: Promise<{ step: string }> }
function error(message: string, status: number) {
  return new NextResponse(message, { status, headers })
}

export async function GET(req: NextRequest, ctx: Context) {
  const cfg = operatorSso()
  if (!cfg || req.nextUrl.origin !== cfg.origin) return error('Unavailable.', 404)
  const { step } = await ctx.params
  const now = Math.floor(Date.now() / 1000)
  if (step === 'start') {
    const state = oidc.randomState(),
      nonce = oidc.randomNonce(),
      verifier = oidc.randomPKCECodeVerifier()
    const url = oidc.buildAuthorizationUrl(cfg.config, {
      redirect_uri: cfg.callback,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    })
    const res = NextResponse.redirect(url, { headers })
    res.cookies.set(FLOW, await seal(cfg, FLOW, { state, nonce, verifier }, now + 300), {
      ...cookieOptions,
      maxAge: 300,
    })
    return res
  }
  if (step !== 'callback') return error('Unavailable.', 404)
  let res: NextResponse
  try {
    const flow = flowSchema.parse(await unseal(cfg, FLOW, req.cookies.get(FLOW)?.value ?? ''))
    const tokens = await oidc.authorizationCodeGrant(
      cfg.config,
      new URL(cfg.callback + req.nextUrl.search),
      {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.verifier,
        idTokenExpected: true,
      },
    )
    const claims = tokens.claims()
    const identity = identitySchema.parse(claims)
    if (claims?.email_verified === false) throw new Error('Email unverified')
    const owner = await lookupOwner(cfg, identity, true)
    if (!owner) throw new Error('Identity unavailable')
    // Keep delegated staff sessions at ten minutes. The provider may
    // require a new sign-in sooner, even for the primary owner.
    const lifetime = owner.role === 'owner' ? 30 * 60 : 10 * 60
    const exp = Math.min(identity.exp, now + lifetime)
    if (exp <= now) throw new Error('Expired')
    res = NextResponse.redirect(new URL('/server-admin', cfg.origin), { headers })
    res.cookies.set(
      SESSION,
      await seal(
        cfg,
        SESSION,
        {
          sub: identity.sub,
          email: identity.email,
          enrolled: owner.active,
          staff_id: owner.owner_id,
        },
        exp,
      ),
      { ...cookieOptions, maxAge: exp - now },
    )
  } catch {
    res = error(
      'Heard Admin sign-in could not be verified. Start a new sign-in from /server-admin.',
      403,
    )
  }
  res.cookies.set(FLOW, '', { ...cookieOptions, maxAge: 0 })
  return res
}

export async function POST(req: NextRequest, ctx: Context) {
  const cfg = ownerSettings()
  if (!cfg || (await ctx.params).step !== 'logout') return error('Unavailable.', 404)
  if (
    req.headers.get('origin') !== cfg.origin ||
    (!localOwnerSettings() && req.nextUrl.origin !== cfg.origin)
  )
    return error('Forbidden.', 403)
  const res = NextResponse.redirect(new URL('/server-admin', cfg.origin), { status: 303, headers })
  for (const name of [FLOW, SESSION]) res.cookies.set(name, '', { ...cookieOptions, maxAge: 0 })
  return res
}
