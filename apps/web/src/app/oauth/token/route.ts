import type { NextRequest } from 'next/server'
import { PROFILE_CALLBACK, PROFILE_ISSUER, PROFILE_SCOPE, validExchange } from '@/lib/profile-oauth'
import {
  boundedText,
  digest,
  issuerEnabled,
  oauthResponse,
  secret,
} from '@/lib/server/profile-oauth'
import { createAdminClient } from '@/lib/server/supabase-admin'
export async function POST(req: NextRequest) {
  try {
    if (
      !issuerEnabled(req) ||
      !req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')
    )
      return oauthResponse({ error: 'invalid_request' }, 400)
    const form = new URLSearchParams((await boundedText(req, 4096)) || '')
    if (!validExchange(form)) return oauthResponse({ error: 'invalid_request' }, 400)
    const token = 'hpa_' + secret()
    const { data } = await createAdminClient()
      .rpc('exchange_profile_oauth_code', {
        p_issuer: PROFILE_ISSUER,
        p_client: 'liven',
        p_redirect: PROFILE_CALLBACK,
        p_code: digest(form.get('code')!),
        p_challenge: digest(form.get('code_verifier')!),
        p_token: digest(token),
      })
      .throwOnError()
    return data === true
      ? oauthResponse({
          token_type: 'Bearer',
          access_token: token,
          expires_in: 300,
          scope: PROFILE_SCOPE,
        })
      : oauthResponse({ error: 'invalid_grant' }, 400)
  } catch {
    return oauthResponse({ error: 'temporarily_unavailable' }, 503)
  }
}
