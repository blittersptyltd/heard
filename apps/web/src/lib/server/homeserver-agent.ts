import 'server-only'
import { registerMatrixAccount } from './homeserver-admin'

export interface AgentSession {
  accessToken: string
  deviceId: string
}

/** Logs an account in with a password. Used for agents whose password the service keeps encrypted. */
export async function loginWithPassword(
  homeserverUrl: string,
  username: string,
  password: string,
  deviceName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AgentSession> {
  const res = await fetchImpl(`${homeserverUrl}/_matrix/client/v3/login`, {
    method: 'POST',
    body: JSON.stringify({
      type: 'm.login.password',
      identifier: { type: 'm.id.user', user: username },
      password,
      initial_device_display_name: deviceName,
    }),
  })
  if (!res.ok) throw new Error(`agent login failed (${res.status})`)
  const json = (await res.json()) as { access_token: string; device_id: string }
  return { accessToken: json.access_token, deviceId: json.device_id }
}

/** Ends every session of an account (all devices). */
export async function logoutAll(
  homeserverUrl: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await fetchImpl(`${homeserverUrl}/_matrix/client/v3/logout/all`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  })
}

export async function setDisplayName(
  homeserverUrl: string,
  accessToken: string,
  userId: string,
  displayName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await fetchImpl(
    `${homeserverUrl}/_matrix/client/v3/profile/${encodeURIComponent(userId)}/displayname`,
    {
      method: 'PUT',
      headers: { Authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ displayname: displayName }),
    },
  )
}

export { registerMatrixAccount }
