import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
export const gatewayConfig = z.object({
  MATRIX_UPSTREAM: z.string().url(),
  HEARD_AUTH_URL: z.string().url(),
  AUTH_GATEWAY_KEY: z.string().min(32),
  PORT: z.coerce.number().int().positive().default(8008),
})
export function trustedHeader(value: string | undefined, key: string): boolean {
  const a = Buffer.from(value ?? ''),
    b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function routeRequest(
  raw: string,
  method: string,
  trusted: boolean,
): 'proxy' | 'login' | 'deny' | 'health' {
  let path: string
  try {
    path = decodeURIComponent(raw.split('?')[0] ?? '')
  } catch {
    return 'deny'
  }
  // Reject ambiguous encodings before URL parsing or proxy normalization.
  if (
    /[%\\\s]/.test(path) ||
    path.includes('//') ||
    path.split('/').some((p) => p === '.' || p === '..')
  )
    return 'deny'
  if (path === '/health' && method === 'GET') return 'health'
  if (!/^\/(?:_matrix\/|_synapse\/admin\/|\.well-known\/matrix\/)/.test(path)) return 'deny'
  if (trusted) return 'proxy'
  if (path.startsWith('/_synapse/')) return 'deny'
  // SDKs discover supported versions before login/sync. This endpoint is
  // deliberately unversioned and does not issue credentials.
  if (path === '/_matrix/client/versions')
    return method === 'GET' || method === 'HEAD' ? 'proxy' : 'deny'
  if (
    path.startsWith('/_matrix/client/') &&
    !/^\/_matrix\/client\/(?:v1|v3|r0|unstable)\//.test(path)
  )
    return 'deny'
  if (/^\/_matrix\/client\/[^/]+\/login$/.test(path))
    return method === 'GET' ? 'proxy' : method === 'POST' ? 'login' : 'deny'
  // All credential mutation/issuance paths go through heard. This also blocks
  // legacy registration-token and email-reset flows, regardless of API version.
  if (
    /^\/_matrix\/client\/[^/]+\/(?:register|login(?:\/|$)|account\/(?:password|3pid)|refresh(?:\/|$))/.test(
      path,
    )
  )
    return 'deny'
  // No delegated OIDC/JWT/SSO/QR token issuance is enabled on this installation.
  if (
    path.startsWith('/_matrix/client/unstable/') &&
    /(?:login|oauth|oidc|auth|register|password)/i.test(path)
  )
    return 'deny'
  return 'proxy'
}
export const matrixLogin = z.object({
  type: z.literal('m.login.password'),
  identifier: z
    .object({ type: z.literal('m.id.user'), user: z.string().trim().min(1).max(255) })
    .optional(),
  user: z.string().trim().min(1).max(255).optional(),
  password: z.string().min(1).max(1024),
  device_id: z.string().min(1).max(255).optional(),
})
