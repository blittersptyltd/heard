import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
export const gatewayConfig = z.object({
  MATRIX_UPSTREAM: z.string().url(),
  HEARD_AUTH_URL: z.string().url(),
  AUTH_GATEWAY_KEY: z.string().min(32),
  FEDERATION_WORKER_KEY: z.string().min(32).optional(),
  HEARD_OPENID_PROVIDER: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,128}$/)
    .optional(),
  HEARD_OPENID_APP_ORIGIN: z.string().url().optional(),
  PORT: z.coerce.number().int().positive().default(8008),
})
export function trustedHeader(value: string | undefined, key: string): boolean {
  const a = Buffer.from(value ?? ''),
    b = Buffer.from(key)
  return a.length === b.length && timingSafeEqual(a, b)
}
/** Only this instance's registered SSO return address can receive a login token. */
export function isOpenIdBrowserRoute(
  raw: string,
  method: string,
  provider?: string,
  appOrigin?: string,
) {
  if (method !== 'GET' || !provider || !appOrigin) return false
  const separator = raw.indexOf('?')
  const path = separator === -1 ? raw : raw.slice(0, separator)
  const query = separator === -1 ? '' : raw.slice(separator + 1)
  if (path === `/_tuwunel/sso/callback/${provider}`) return true
  if (path !== `/_matrix/client/v3/login/sso/redirect/${provider}`) return false
  const params = new URLSearchParams(query)
  const redirect = params.get('redirectUrl')
  if (params.size !== 1 || !redirect) return false
  const prefix = new URL('/api/auth/openid/callback', appOrigin).href + '?state='
  return redirect.startsWith(prefix) && /^[A-Za-z0-9_-]{43}$/.test(redirect.slice(prefix.length))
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
  // Push rule IDs are opaque data. Heard embeds encoded room/event IDs, and
  // the SDK encodes the whole ID again. Permit those data escapes only here;
  // never allow encoded separators, traversal or credential-route escapes.
  const pushRule = path.match(
    /^\/_matrix\/client\/(?:v1|v3|r0)\/pushrules\/global\/(?:override|underride|sender|room|content)\/([^/]+)(?:\/(?:actions|enabled))?$/,
  )
  const checkedPath = pushRule
    ? path.replace(pushRule[1]!, pushRule[1]!.replace(/%(?:21|24|3a|40|2b|3d)/gi, '_'))
    : path
  // Reject ambiguous encodings before URL parsing or proxy normalization.
  if (
    /[%\\\s]/.test(checkedPath) ||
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

/** Coarse outer-event protection. Encrypted post/comment semantics stay in the SDK. */
export function agentWriteKind(raw: string, method: string): 'event' | 'upload' | undefined {
  const path = decodeURIComponent(raw.split('?')[0] ?? '')
  if (method === 'PUT' && /^\/_matrix\/client\/[^/]+\/rooms\/[^/]+\/send\//.test(path))
    return 'event'
  if (method === 'POST' && /^\/_matrix\/(?:media\/[^/]+|client\/[^/]+\/media)\/upload$/.test(path))
    return 'upload'
  return undefined
}

export class AgentWriteLimiter {
  private usage = new Map<string, { events: number[]; bytes: number; day: number }>()
  private now: () => number
  constructor(now = Date.now) {
    this.now = now
  }
  private entry(userId: string) {
    const now = this.now()
    for (const [id, value] of this.usage) if (now - value.day >= 86_400_000) this.usage.delete(id)
    let value = this.usage.get(userId)
    if (!value) {
      if (this.usage.size >= 10_000) throw new Error('rate_limit_capacity')
      value = { events: [], bytes: 0, day: now }
      this.usage.set(userId, value)
    }
    value.events = value.events.filter((ts) => ts > now - 60_000)
    return value
  }
  consume(userId: string) {
    const entry = this.entry(userId)
    if (entry.events.length >= 120) return false
    entry.events.push(this.now())
    return true
  }
  bytes(userId: string, size: number) {
    const entry = this.entry(userId)
    if (entry.bytes + size > 512 * 1024 * 1024) return false
    entry.bytes += size
    return true
  }
}

// Only classifications cross the gateway boundary. Never forward captions,
// attachment URLs, access tokens or encrypted payloads to the policy endpoint.
export function publicationMetadata(actor: string, event: string, raw: unknown) {
  const service = /^@(ai|agent)\./.test(actor)
  const body = z.record(z.string(), z.unknown()).parse(raw)
  const post = event === 'au.heard.post'
  const content = z.record(z.string(), z.unknown()).parse(body['m.new_content'] ?? body)
  const scheduled = content.scheduled === true || content.scheduledAt != null
  const origin = z
    .object({
      aiText: z.boolean().optional(),
      aiMedia: z.array(z.number().int().min(0).max(11)).max(12).optional(),
      assistant: z.boolean().optional(),
      automated: z.boolean().optional(),
      declared: z.boolean().optional(),
    })
    .optional()
    .parse(content.disclosure)
  if (
    !post &&
    !service &&
    !scheduled &&
    !origin?.automated &&
    !origin?.assistant &&
    !origin?.aiText &&
    !origin?.aiMedia?.length
  )
    return
  return { actor, service, post, scheduled, builtIn: actor.startsWith('@ai.'), origin }
}
