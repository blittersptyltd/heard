import type { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  PROFILE_CALLBACK,
  PROFILE_ISSUER,
  PROFILE_SCOPE,
  validAuthorization,
  profileCallback,
} from '@/lib/profile-oauth'
import {
  boundedText,
  digest,
  issuerEnabled,
  oauthMember,
  oauthResponse,
  secret,
} from '@/lib/server/profile-oauth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { CONFIRMATION_COOKIE } from '@/lib/server/settings-confirmation'
import { securitySummary } from '@/lib/server/security'
import { securityDeps } from '@/lib/server/security-deps'

const action = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('allow'),
      query: z.string().max(2048),
      member: z.string().min(1).max(255),
    })
    .strict(),
  z.object({ action: z.literal('revoke') }).strict(),
  z.object({ action: z.literal('dismiss'), id: z.uuid() }).strict(),
])
async function manage(req: NextRequest) {
  if (!issuerEnabled(req)) return oauthResponse({ error: 'Unavailable on this instance.' }, 404)
  const member = await oauthMember(req)
  if (!member) return oauthResponse({ error: 'Sign in with your Heard member account.' }, 401)
  const db = createAdminClient()
  const grant = { owner_id: member, issuer: PROFILE_ISSUER, client_id: 'liven' }
  if (req.method === 'GET') {
    if (req.nextUrl.searchParams.get('view') === 'summary') {
      const { data } = await db
        .from('profile_oauth_grants')
        .select('proposal_id,exchanged,code_expires_at,token_expires_at,token_hash')
        .match(grant)
        .maybeSingle()
        .throwOnError()
      return oauthResponse({
        grant: data
          ? {
              proposal_id: data.proposal_id,
              authorizedUntil: data.exchanged
                ? data.token_hash
                  ? data.token_expires_at
                  : null
                : data.code_expires_at,
            }
          : null,
      })
    }
    const { data } = await db
      .from('profile_oauth_grants')
      .select('proposal_id,proposal,token_expires_at')
      .match(grant)
      .maybeSingle()
      .throwOnError()
    return oauthResponse({ grant: data })
  }
  if (
    req.headers.get('origin') !== PROFILE_ISSUER ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return oauthResponse({ error: 'Invalid request.' }, 400)
  const parsed = action.safeParse(JSON.parse((await boundedText(req, 4096)) || 'null'))
  if (!parsed.success) return oauthResponse({ error: 'Invalid request.' }, 400)
  const data = parsed.data
  if (data.action === 'revoke')
    await db.from('profile_oauth_grants').delete().match(grant).throwOnError()
  else if (data.action === 'dismiss')
    await db
      .from('profile_oauth_grants')
      .update({ proposal: null, proposal_id: null })
      .match(grant)
      .eq('proposal_id', data.id)
      .throwOnError()
  else {
    const params = new URLSearchParams(data.query)
    if (data.member !== member || !validAuthorization(params))
      return oauthResponse({ error: 'Invalid authorization request.' }, 400)
    const summary = await securitySummary(securityDeps(), member, {
      token: req.headers.get('authorization')!.slice(7).trim(),
      cookie: req.cookies.get(CONFIRMATION_COOKIE)?.value,
    })
    if (!summary.confirmedUntil || summary.confirmedUntil <= Date.now())
      return oauthResponse({ error: 'Confirm your identity to continue.' }, 403)
    const code = secret()
    await db
      .from('profile_oauth_grants')
      .upsert(
        {
          ...grant,
          scope: PROFILE_SCOPE,
          redirect_uri: PROFILE_CALLBACK,
          challenge: params.get('code_challenge'),
          code_hash: digest(code),
          code_expires_at: new Date(Date.now() + 120000).toISOString(),
          exchanged: false,
          token_hash: null,
          token_expires_at: null,
        },
        { onConflict: 'owner_id,client_id,issuer', defaultToNull: false },
      )
      .throwOnError()
    return oauthResponse({ redirect: profileCallback(params.get('state')!, { code }) })
  }
  return oauthResponse({ ok: true })
}
export async function GET(req: NextRequest) {
  try {
    return await manage(req)
  } catch {
    return oauthResponse({ error: 'Connection unavailable.' }, 503)
  }
}
export const POST = GET
