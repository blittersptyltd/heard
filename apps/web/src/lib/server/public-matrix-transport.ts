import 'server-only'
import { Pool, fetch as pooledFetch } from 'undici'
import { serverEnv } from './env'

// Keep the service login and small visibility reads on the same connections.
// Next can load separate route bundles on one worker. Reuse only the
// ordinary service login and pool within one deployment and account.
// No room data or visibility decisions live here.
type Runtime = { pool?: Pool; checks?: Pool; session?: Promise<string> }
const workerKey = Symbol.for('heard.publicMatrixRuntime.v1')
const worker = globalThis as typeof globalThis & { [workerKey]?: { id: string; runtime: Runtime } }
let runtime: Runtime | undefined
export function publicMatrixRuntime(): Runtime {
  if (runtime) return runtime
  // Standalone containers replace the whole Node process on deployment.
  // Share one ordinary login between directory, visitor and ActivityPub routes.
  const deployment =
    process.env.VERCEL_DEPLOYMENT_ID ||
    (process.env.HEARD_LOCAL_ONLY !== undefined ? 'standalone' : undefined)
  if (!deployment) return (runtime = {})
  const env = serverEnv()
  const id = JSON.stringify([deployment, env.HOMESERVER_URL, env.HOMESERVER_SERVICE_USER])
  if (worker[workerKey]?.id !== id) worker[workerKey] = { id, runtime: {} }
  runtime = worker[workerKey].runtime
  return runtime
}

export async function publicMatrixRequest(
  path: string,
  headers: Headers,
  loginBody?: string,
): Promise<Response> {
  const base = serverEnv().HOMESERVER_URL
  const url = new URL(base + path)
  if (url.origin !== new URL(base).origin) throw new Error('unexpected_matrix_origin')
  const init = {
    method: loginBody ? 'POST' : 'GET',
    body: loginBody,
    headers: Object.fromEntries(headers),
    redirect: 'error' as const,
    cache: 'no-store' as const,
    signal: AbortSignal.timeout(15_000),
  }
  if (url.protocol !== 'https:') return fetch(url, init)
  // A non-idempotent POST queued behind another request on one Undici
  // connection waits even over HTTP/2. Give independent worker calls
  // separate lanes, leaving the ordinary Matrix read pool available.
  const check = path === '/_heard/federation/check' && init.method === 'POST'
  const dispatcher = matrixPool(url, check)
  try {
    const response = await pooledFetch(url, { ...init, dispatcher })
    return new Response(response.body as ReadableStream<Uint8Array> | null, {
      status: response.status,
      headers: Object.fromEntries(response.headers),
    })
  } catch (error) {
    // A frozen worker can resume with a stale socket. Only replay safe reads,
    // within the original deadline. Never turn an HTTP denial into a retry.
    if (loginBody || init.signal.aborted) throw error
    return fetch(url, init)
  }
}

function matrixPool(url: URL, check: boolean) {
  const state = publicMatrixRuntime()
  const pool = check ? 'checks' : 'pool'
  return (state[pool] ??= new Pool(url.origin, {
    allowH2: true,
    connections: check ? 4 : 2,
    pipelining: check ? 1 : 6,
    keepAliveTimeout: 60_000,
    keepAliveMaxTimeout: 60_000,
  }))
}

// Best effort on the Sydney instance that receives the callback. Reuse the
// exact dispatcher for worker POSTs without forwarding any credentials.
export async function warmCheckPool(coldOnly = false) {
  const url = new URL('https://matrix.heardme.app/health')
  if (new URL(serverEnv().HOMESERVER_URL).origin !== url.origin) return
  const dispatcher = matrixPool(url, true)
  if (
    dispatcher.stats.running ||
    dispatcher.stats.pending ||
    (coldOnly && dispatcher.stats.connected)
  )
    return
  const connected = dispatcher.stats.connected > 0
  const start = performance.now()
  const response = await pooledFetch(url, {
    dispatcher,
    headers: { 'X-Railway-Debug': '1' },
    method: 'GET',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(2500),
  })
  await response.arrayBuffer()
  if (!response.ok) throw Error('Gateway health unavailable')
  const ms = Math.round(performance.now() - start)
  const edge = response.headers.get('x-railway-edge')
  const zone = response.headers.get('x-railway-upstream-zone')
  if (edge && /^[a-z0-9]{3,8}$/.test(edge) && zone && /^railway\/[a-z0-9-]{1,50}$/.test(zone))
    console.info('Federation health route', {
      region: process.env.VERCEL_REGION,
      edge,
      zone,
      ms,
      connected,
      coldOnly,
    })
  return ms
}
