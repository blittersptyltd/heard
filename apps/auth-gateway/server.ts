import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  gatewayConfig,
  routeRequest,
  isOpenIdBrowserRoute,
  trustedHeader,
  matrixLogin,
  agentWriteKind,
  AgentWriteLimiter,
  publicationMetadata,
} from './gateway.ts'
export function createGatewayServer(config: z.infer<typeof gatewayConfig>) {
  const upstream = new URL(config.MATRIX_UPSTREAM)
  const limiter = new AgentWriteLimiter()
  const identities = new Map<string, { userId: string; expires: number }>()
  const server = createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(JSON.stringify(body))
    }
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '600',
        })
        res.end()
        return
      }
      const trusted = trustedHeader(
        typeof req.headers['x-heard-gateway-key'] === 'string'
          ? req.headers['x-heard-gateway-key']
          : undefined,
        config.AUTH_GATEWAY_KEY,
      )
      // Fixed public GET/HEAD only. Pass no cookies, original request headers,
      // arbitrary URLs or query parameters to the private worker.
      const path = req.url?.split('?', 1)[0] ?? ''
      if (path.startsWith('/_heard/public-post/')) {
        const match =
          /^\/_heard\/public-post\/([a-z0-9][a-z0-9._-]{0,127})\/(literal|encoded)\/([\w-]{1,255})$/.exec(
            path,
          )
        if (!match || /^herd\.[a-f0-9]{32}$/.test(match[1]!)) return reply(404, {})
        if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, {})
        const unavailable = () => {
          res.setHeader('Retry-After', '1')
          reply(503, {})
        }
        if (!config.FEDERATION_WORKER_KEY) return unavailable()
        try {
          const result = await fetch('http://heard-federation-pilot.railway.internal:8080/post', {
            method: 'POST',
            headers: {
              'x-worker-key': config.FEDERATION_WORKER_KEY,
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              username: match[1],
              literal: match[2] === 'literal',
              eventId: '$' + match[3],
            }),
            redirect: 'error',
            signal: AbortSignal.timeout(15000),
          })
          if (!result.ok) {
            await result.body?.cancel()
            return result.status === 404 ? reply(404, {}) : unavailable()
          }
          const note = await result.json()
          const actor = 'https://heardme.app/ap/' + match[1]
          const id = actor + '/posts/' + (match[2] === 'literal' ? '$' : '%24') + match[3]
          if (
            note?.type !== 'Note' ||
            note.id !== id ||
            note.attributedTo !== actor ||
            !Array.isArray(note.to) ||
            !note.to.includes('https://www.w3.org/ns/activitystreams#Public')
          )
            return unavailable()
          res.writeHead(200, {
            'Content-Type': 'application/activity+json',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          })
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify(note))
          return
        } catch {
          return unavailable()
        }
      }
      // One public signed inbox, routed to a fixed private destination.
      // Never forward client auth, proxy headers, cookies or worker credentials.
      if (
        req.url === '/ap/braddown/inbox' &&
        req.method === 'POST' &&
        config.FEDERATION_WORKER_KEY
      ) {
        const headers: Record<string, string> = { host: 'heardme.app' }
        for (const name of [
          'signature',
          'date',
          'digest',
          'content-type',
          'accept',
          'user-agent',
        ]) {
          const value = req.headers[name]
          if (typeof value === 'string') headers[name] = value
        }
        if (!headers.signature || !headers.date || !headers.digest) return reply(400, {})
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of req) {
          size += chunk.length
          if (size > 65536) return reply(413, {})
          chunks.push(chunk)
        }
        const result = await fetch('http://heard-federation-pilot.railway.internal:8080/delivery', {
          method: 'POST',
          headers: {
            'x-worker-key': config.FEDERATION_WORKER_KEY,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ headers, body: Buffer.concat(chunks).toString('base64') }),
          redirect: 'error',
          signal: AbortSignal.timeout(25000),
        })
        await result.body?.cancel()
        return reply([202, 400, 404, 413].includes(result.status) ? result.status : 503, {})
      }
      // Server-only read-only pilot. Fixed destination, no forwarding the
      // gateway credential or arbitrary client headers to the private worker.
      if (
        req.url === '/_heard/federation/check' &&
        req.method === 'POST' &&
        trusted &&
        config.FEDERATION_WORKER_KEY
      ) {
        const chunks: Buffer[] = []
        let length = 0
        for await (const chunk of req) {
          length += chunk.length
          if (length > 131072) return reply(413, {})
          chunks.push(chunk)
        }
        const headers = new Headers({
          'content-type': 'application/json',
          'x-worker-key': config.FEDERATION_WORKER_KEY,
        })
        if (req.headers.authorization) headers.set('authorization', req.headers.authorization)
        const result = await fetch('http://heard-federation-pilot.railway.internal:8080/check', {
          method: 'POST',
          headers,
          body: Buffer.concat(chunks),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!result.ok) {
          await result.body?.cancel()
          return reply(result.status === 400 ? 400 : 503, {})
        }
        return reply(200, await result.json())
      }
      const route = isOpenIdBrowserRoute(
        req.url ?? '',
        req.method ?? '',
        config.HEARD_OPENID_PROVIDER,
        config.HEARD_OPENID_APP_ORIGIN,
      )
        ? 'proxy'
        : routeRequest(req.url ?? '', req.method ?? '', trusted)
      if (route === 'health') {
        reply(200, { ok: true })
        return
      }
      if (route === 'deny') {
        reply(403, {
          errcode: 'M_FORBIDDEN',
          error: 'Use heard account security to authenticate or change credentials.',
        })
        return
      }
      if (route === 'login') {
        let raw = ''
        for await (const chunk of req) {
          raw += chunk.toString()
          if (Buffer.byteLength(raw) > 8192) {
            reply(413, { errcode: 'M_TOO_LARGE', error: 'Request too large.' })
            return
          }
        }
        let body: unknown
        try {
          body = JSON.parse(raw)
        } catch {
          reply(400, { errcode: 'M_BAD_JSON', error: 'Invalid JSON.' })
          return
        }
        const parsed = matrixLogin.safeParse(body)
        if (!parsed.success || !(parsed.data.identifier?.user ?? parsed.data.user)) {
          reply(400, { errcode: 'M_BAD_JSON', error: 'Password login is required.' })
          return
        }
        const data = parsed.data
        const response = await fetch(config.HEARD_AUTH_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-heard-gateway-key': config.AUTH_GATEWAY_KEY,
            'x-heard-client-ip':
              typeof req.headers['x-real-ip'] === 'string'
                ? req.headers['x-real-ip']
                : (req.socket.remoteAddress ?? 'gateway'),
          },
          body: JSON.stringify({
            action: 'login',
            username: data.identifier?.user ?? data.user,
            password: data.password,
            ...(data.device_id ? { deviceId: data.device_id } : {}),
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(30_000),
        })
        if (!response.headers.get('content-type')?.includes('application/json')) {
          reply(503, { errcode: 'M_UNKNOWN', error: 'Authentication unavailable.' })
          return
        }
        const result = (await response.json()) as {
          session?: unknown
          methods?: string[]
          error?: string
        }
        if (response.ok && result.session) reply(200, result.session)
        else
          reply(response.status, {
            errcode: result.methods ? 'M_UNAUTHORIZED' : 'M_FORBIDDEN',
            error: result.methods
              ? 'Two-step verification is required. Log in through heard.'
              : (result.error ?? 'Authentication unavailable.'),
          })
        return
      }
      const writeKind = trusted ? undefined : agentWriteKind(req.url ?? '', req.method ?? '')
      let agentUserId: string | undefined
      let eventBytes: Buffer | undefined
      if (writeKind) {
        const authorization =
          req.headers.authorization ??
          `Bearer ${new URL(req.url ?? '/', 'http://gateway').searchParams.get('access_token') ?? ''}`
        const key = createHash('sha256').update(authorization).digest('hex')
        const cached = identities.get(key)
        let userId = cached && cached.expires > Date.now() ? cached.userId : undefined
        if (!userId) {
          const identity = await fetch(new URL('/_matrix/client/v3/account/whoami', upstream), {
            headers: { Authorization: authorization },
            redirect: 'error',
            signal: AbortSignal.timeout(5000),
          })
          if (!identity.ok || !identity.headers.get('content-type')?.includes('application/json')) {
            reply(401, { errcode: 'M_UNKNOWN_TOKEN', error: 'Authentication required.' })
            return
          }
          const parsed = z
            .object({
              user_id: z
                .string()
                .regex(/^@[^:]+:.+$/)
                .max(255),
            })
            .safeParse(await identity.json())
          if (!parsed.success) {
            reply(401, { errcode: 'M_UNKNOWN_TOKEN', error: 'Authentication required.' })
            return
          }
          userId = parsed.data.user_id
          if (identities.size >= 1000) identities.delete(identities.keys().next().value!)
          identities.set(key, { userId, expires: Date.now() + 60_000 })
        }
        if (/^@(ai\.|agent\.)/.test(userId)) {
          agentUserId = userId
          if (!limiter.consume(userId)) {
            reply(429, {
              errcode: 'M_LIMIT_EXCEEDED',
              error: 'Agent write rate exceeded.',
              retry_after_ms: 60_000,
            })
            return
          }
        }
        if (writeKind === 'event') {
          const event =
            decodeURIComponent((req.url ?? '').split('?')[0]!)
              .split('/send/')[1]
              ?.split('/')[0] ?? ''
          if (
            ['au.heard.post', 'm.room.message', 'm.room.encrypted', 'm.sticker'].includes(event)
          ) {
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of req) {
              size += chunk.length
              if (size > 1048576 || (agentUserId && !limiter.bytes(agentUserId, chunk.length))) {
                reply(413, { errcode: 'M_TOO_LARGE', error: 'Event limit exceeded.' })
                return
              }
              chunks.push(chunk)
            }
            eventBytes = Buffer.concat(chunks)
            let signal
            try {
              const raw = JSON.parse(eventBytes.toString())
              signal = publicationMetadata(userId, event, raw)
              if (signal?.post && (signal.service || signal.scheduled)) {
                const post = raw['m.new_content'] ?? raw
                post.disclosure = { ...signal.origin, automated: true }
                eventBytes = Buffer.from(JSON.stringify(raw))
              }
            } catch {
              reply(400, { errcode: 'M_BAD_JSON', error: 'Invalid event metadata.' })
              return
            }
            if (signal) {
              const result = await fetch(new URL('/api/automation', config.HEARD_AUTH_URL), {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-heard-gateway-key': config.AUTH_GATEWAY_KEY,
                },
                body: JSON.stringify(signal),
                redirect: 'error',
                signal: AbortSignal.timeout(6000),
              })
              if (!result.ok || !((await result.json()) as { ok?: boolean }).ok) {
                reply(result.status === 403 ? 403 : 503, {
                  errcode: 'M_FORBIDDEN',
                  error: 'Server publication policy refused this event.',
                })
                return
              }
            }
          }
        }
      }
      const headers: import('node:http').OutgoingHttpHeaders = {
        ...req.headers,
        host: upstream.host,
      }
      delete headers['x-heard-gateway-key']
      delete headers['x-heard-client-ip']
      delete headers.connection
      if (eventBytes) {
        delete headers['transfer-encoding']
        headers['content-length'] = String(eventBytes.length)
      }
      const request = (upstream.protocol === 'https:' ? httpsRequest : httpRequest)(
        {
          hostname: upstream.hostname,
          port: upstream.port,
          protocol: upstream.protocol,
          path: req.url,
          method: req.method,
          headers,
        },
        (response) => {
          res.writeHead(response.statusCode ?? 502, response.headers)
          pipeline(response, res).catch(() => res.destroy())
        },
      )
      request.on('error', () => {
        if (!res.headersSent) reply(502, { errcode: 'M_UNKNOWN', error: 'Homeserver unavailable.' })
        else res.destroy()
      })
      request.setTimeout(120_000, () => request.destroy())
      if (eventBytes) request.end(eventBytes)
      else if (agentUserId) {
        let bytes = 0
        const maximum = writeKind === 'upload' ? 24 * 1024 * 1024 + 65_536 : 1_048_576
        const meter = new Transform({
          transform(chunk: Buffer, _encoding, done) {
            bytes += chunk.length
            if (bytes > maximum || !limiter.bytes(agentUserId!, chunk.length)) {
              if (!res.headersSent)
                reply(413, {
                  errcode: 'M_TOO_LARGE',
                  error: 'Agent upload or bandwidth limit exceeded.',
                })
              done(new Error('agent_bandwidth_limit'))
            } else done(null, chunk)
          },
        })
        await pipeline(req, meter, request)
      } else await pipeline(req, request)
    } catch {
      if (!res.headersSent)
        reply(503, { errcode: 'M_UNKNOWN', error: 'Authentication unavailable.' })
      else res.destroy()
    }
  })
  server.headersTimeout = 15_000
  server.requestTimeout = 120_000
  return server
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const config = gatewayConfig.parse(process.env)
  createGatewayServer(config).listen(config.PORT, '::')
}
