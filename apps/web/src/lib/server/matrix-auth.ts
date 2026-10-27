import 'server-only'
import type { NextRequest } from 'next/server'
import { serverEnv } from './env'

/**
 * The heard service trusts the homeserver for identity: a request carries the
 * person's Matrix access token and we ask the homeserver who it belongs to.
 */
export async function whoIs(
  req: NextRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  return (await whoIsDevice(req, fetchImpl))?.userId ?? null
}

/** Device identity must come from the bearer token, never from request JSON. */
export async function whoIsDevice(
  req: NextRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ userId: string; deviceId: string | null } | null> {
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return null
  const res = await fetchImpl(`${serverEnv().HOMESERVER_URL}/_matrix/client/v3/account/whoami`, {
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => null)
  if (!res?.ok || !res.headers.get('content-type')?.includes('application/json')) return null
  const json = (await res.json().catch(() => ({}))) as { user_id?: string; device_id?: string }
  return typeof json.user_id === 'string'
    ? { userId: json.user_id, deviceId: typeof json.device_id === 'string' ? json.device_id : null }
    : null
}
