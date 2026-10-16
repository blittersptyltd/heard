import 'server-only'
import { matrixPrivilegedFetch } from './matrix-fetch'

export interface RegisterInput {
  username: string
  password: string
}

export type RegisterResult =
  | { ok: true; userId: string }
  | { ok: false; reason: 'username_taken' | 'invalid_username' | 'homeserver_error' }

interface UiaResponse {
  session?: string
  errcode?: string
  error?: string
  user_id?: string
}

/**
 * Registers a Matrix account through the user-interactive auth flow with the
 * server-held registration token. The token never reaches the browser.
 */
export async function registerMatrixAccount(
  homeserverUrl: string,
  registrationToken: string,
  { username, password }: RegisterInput,
  fetchImpl: typeof fetch = matrixPrivilegedFetch,
): Promise<RegisterResult> {
  const url = `${homeserverUrl}/_matrix/client/v3/register`
  const body = { username, password, inhibit_login: true }

  const first = await fetchImpl(url, { method: 'POST', body: JSON.stringify(body) })
  const firstJson = (await first.json().catch(() => ({}))) as UiaResponse
  if (firstJson.errcode === 'M_USER_IN_USE') return { ok: false, reason: 'username_taken' }
  if (firstJson.errcode === 'M_INVALID_USERNAME') return { ok: false, reason: 'invalid_username' }
  if (first.status !== 401 || !firstJson.session) return { ok: false, reason: 'homeserver_error' }

  const second = await fetchImpl(url, {
    method: 'POST',
    body: JSON.stringify({
      ...body,
      auth: {
        type: 'm.login.registration_token',
        token: registrationToken,
        session: firstJson.session,
      },
    }),
  })
  const secondJson = (await second.json().catch(() => ({}))) as UiaResponse
  if (secondJson.errcode === 'M_USER_IN_USE') return { ok: false, reason: 'username_taken' }
  if (secondJson.errcode === 'M_INVALID_USERNAME') return { ok: false, reason: 'invalid_username' }
  if (!second.ok || !secondJson.user_id) return { ok: false, reason: 'homeserver_error' }
  return { ok: true, userId: secondJson.user_id }
}
