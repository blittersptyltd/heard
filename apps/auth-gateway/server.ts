import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import type { z } from 'zod'
import { gatewayConfig, routeRequest, trustedHeader, matrixLogin } from './gateway.ts'
export function createGatewayServer(config: z.infer<typeof gatewayConfig>) {
  const upstream = new URL(config.MATRIX_UPSTREAM)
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
      const route = routeRequest(req.url ?? '', req.method ?? '', trusted)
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
      const headers: import('node:http').OutgoingHttpHeaders = {
        ...req.headers,
        host: upstream.host,
      }
      delete headers['x-heard-gateway-key']
      delete headers['x-heard-client-ip']
      delete headers.connection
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
      await pipeline(req, request)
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
