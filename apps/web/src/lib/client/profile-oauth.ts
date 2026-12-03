import { validAuthorization, type ProfileProposal } from '../profile-oauth'
import { loadSession } from './session'
const pendingKey = 'heard.oauth.continue'
export function rememberOAuthRequest(search: string) {
  if (validAuthorization(new URLSearchParams(search)))
    sessionStorage.setItem(pendingKey, JSON.stringify({ search, until: Date.now() + 600000 }))
}
export function resumeOAuthRequest() {
  try {
    const raw = sessionStorage.getItem(pendingKey)
    sessionStorage.removeItem(pendingKey)
    if (!raw) return
    const { search, until } = JSON.parse(raw)
    if (
      typeof search === 'string' &&
      until > Date.now() &&
      validAuthorization(new URLSearchParams(search))
    )
      return '/oauth/authorize?' + new URLSearchParams(search)
  } catch {
    return
  }
}
export interface MemberGrant {
  proposal_id: string | null
  proposal: ProfileProposal | null
  token_expires_at: string | null
}
export class MemberOAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}
export async function memberOAuth<T>(body?: Record<string, unknown>, view?: 'summary'): Promise<T> {
  const res = await fetch(view ? '/api/security/oauth?view=summary' : '/api/security/oauth', {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    headers: {
      Authorization: 'Bearer ' + (loadSession()?.accessToken ?? ''),
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw new MemberOAuthError(data.error || 'Connection unavailable.', res.status)
  return data
}
