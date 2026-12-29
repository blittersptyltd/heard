import { createProfilePreviews } from './profile-previews'
import { runOutbound } from '../../src/lib/server/activitypub/outbound'
import { runPublicRead } from '../../src/lib/server/activitypub/public-read'
import { publicLookup } from './posts'
import {
  callback,
  workerSession,
  pilotReader,
  handleDelivery,
  startDirect,
  sessionPush,
} from './direct'
import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { workerCheck } from '../../src/lib/server/activitypub/worker-check'
import { InvalidActivity } from '../../src/lib/server/activitypub/transport'

const key = Buffer.from(process.env.FEDERATION_WORKER_KEY ?? '')
if (key.length < 32) throw Error('Missing worker authentication')
const gateway = 'http://heard-auth-gateway.railway.internal:8008'
const addPreviews = createProfilePreviews()
const server = createServer(async (req, res) => {
  const finish = (status: number, body: object = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
    res.end(JSON.stringify(body))
  }
  if (req.method === 'GET' && req.url === '/health') return finish(200, { ok: true })
  const provided = Buffer.from(String(req.headers['x-worker-key'] ?? ''))
  if (
    req.method !== 'POST' ||
    (req.url !== '/check' && req.url !== '/delivery' && req.url !== '/post') ||
    provided.length !== key.length ||
    !timingSafeEqual(provided, key)
  )
    return finish(403)
  const auth = req.headers.authorization
  try {
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of req) {
      length += chunk.length
      if (length > 131072) return finish(413)
      chunks.push(chunk)
    }
    const read = async (path: string, auth?: string) => {
      const url = new URL(path, gateway)
      if (
        !auth?.startsWith('Bearer ') ||
        url.origin !== gateway ||
        !(
          /^\/_matrix\/client\/v[13]\/rooms\//.test(url.pathname) ||
          ((req.url === '/post' || req.url === '/check') &&
            /^\/_matrix\/client\/v3\/(?:directory\/room|profile)\/[^/]+$/.test(url.pathname))
        )
      )
        throw Error('Invalid Matrix read')
      const response = await fetch(url, {
        headers: { authorization: auth },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      return response
    }
    const input = JSON.parse(Buffer.concat(chunks).toString())
    if (req.url === '/post') {
      const note = await publicLookup(input, callback, async () => (await workerSession(read)).read)
      return note ? finish(200, note) : finish(404)
    }
    if (req.url === '/delivery') {
      const bytes = Buffer.from(input.body, 'base64')
      if (bytes.length > 65536) return finish(413)
      return finish(await handleDelivery(input.headers, bytes, read))
    }
    if (input.op === 'outbound') {
      const result = await runOutbound(input, {
        identify: async () => {
          if (!auth?.startsWith('Bearer ')) return null
          const response = await fetch(gateway + '/_matrix/client/v3/account/whoami', {
            headers: { authorization: auth },
            redirect: 'error',
            signal: AbortSignal.timeout(4000),
          })
          if (response.status === 401 || response.status === 403) {
            await response.body?.cancel()
            return null
          }
          if (!response.ok) throw Error('Identity unavailable')
          const identity = await response.json()
          return typeof identity?.user_id === 'string' ? identity.user_id : null
        },
        session: async () => (await workerSession(read)).read,
      })
      console.info(
        'Outbound worker',
        input.step,
        typeof result.result === 'string' ? result.result : 'checked',
        'ms' in result ? result.ms : 0,
      )
      return finish(200, result)
    }
    if (input.op === 'read') {
      const start = performance.now()
      const session = await workerSession(read)
      const result = await runPublicRead(input, session.read, async (profile) => {
        const media = await workerSession(async (path, auth) => {
          if (
            !/^\/_matrix\/client\/v1\/media\/download\/heardme\.app\/[a-zA-Z0-9_-]{1,255}$/.test(
              path,
            )
          )
            throw Error('Invalid preview')
          return fetch(gateway + path, {
            headers: { authorization: auth },
            redirect: 'error',
            signal: AbortSignal.timeout(1800),
          })
        })
        await addPreviews(profile, media.read)
      })
      console.info('Public Matrix read', input.kind, Math.round(performance.now() - start))
      return finish(200, result)
    }
    if (input.session) return finish(sessionPush(input, auth) ? 200 : 403)
    const result = await workerCheck(input, pilotReader(input.room, read, auth))
    console.info('checked', {
      visible: result.visible,
      verifyMs: result.verifyMs,
      matrixMs: result.matrixMs,
    })
    finish(200, result)
  } catch (error) {
    if (error instanceof InvalidActivity || error instanceof SyntaxError) return finish(400)
    console.warn('Worker check unavailable')
    finish(503)
  }
})
server.requestTimeout = 12000
server.headersTimeout = 5000
server.listen(8080, '::', () => {
  console.info('Federation pilot ready')
  startDirect()
})
process.on('SIGTERM', () => server.close())
