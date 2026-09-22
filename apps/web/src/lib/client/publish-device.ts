export interface PublishCredential {
  accessToken: string
  deviceId: string | null
  /** True when this is a new Matrix device, not the browser session. */
  dedicated: boolean
}

interface LoginTokenBody {
  login_token?: string
  session?: string
  flows?: { stages?: string[] }[]
}

/**
 * Tries to mint a Matrix device named like `heard publish · Elon` from the
 * current session (MSC3882). Homeservers that demand a password for that
 * step cannot be completed here, so we fall back to the current access token.
 * Turning the grant off does not log that session out. After a full sign-out
 * the owner needs to turn the grant on again.
 */
export async function mintPublishCredential(
  session: { homeserverUrl: string; accessToken: string; deviceId: string },
  agentDisplayName: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PublishCredential> {
  const fallback: PublishCredential = {
    accessToken: session.accessToken,
    deviceId: session.deviceId || null,
    dedicated: false,
  }
  if (!session.accessToken) return fallback
  const base = session.homeserverUrl.replace(/\/+$/, '')
  const display = `heard publish · ${agentDisplayName}`.replace(/\s+/g, ' ').trim().slice(0, 100)
  try {
    const loginToken = await requestLoginToken(base, session.accessToken, fetchImpl)
    if (!loginToken) return fallback
    const login = await fetchImpl(`${base}/_matrix/client/v3/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'm.login.token',
        token: loginToken,
        initial_device_display_name: display,
      }),
    })
    const json = (await login.json().catch(() => ({}))) as {
      access_token?: string
      device_id?: string
    }
    if (!login.ok || !json.access_token || !json.device_id) return fallback
    return { accessToken: json.access_token, deviceId: json.device_id, dedicated: true }
  } catch {
    return fallback
  }
}

async function requestLoginToken(
  base: string,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const first = await fetchImpl(`${base}/_matrix/client/v1/login/get_token`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: '{}',
  })
  let body = (await first.json().catch(() => ({}))) as LoginTokenBody
  if (first.ok && body.login_token) return body.login_token
  if (first.status !== 401 || !body.session || !allowsDummy(body)) return null
  const second = await fetchImpl(`${base}/_matrix/client/v1/login/get_token`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ auth: { type: 'm.login.dummy', session: body.session } }),
  })
  body = (await second.json().catch(() => ({}))) as LoginTokenBody
  return second.ok && body.login_token ? body.login_token : null
}

function allowsDummy(body: LoginTokenBody): boolean {
  return (body.flows ?? []).some(
    (flow) =>
      Array.isArray(flow.stages) && flow.stages.length === 1 && flow.stages[0] === 'm.login.dummy',
  )
}
