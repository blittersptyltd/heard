import { startKeepalive } from './keepalive'
import { randomUUID } from 'node:crypto'
import { processDirect, pilotInbox, pilotActor } from '../../src/lib/server/activitypub/direct'
import { exchange, warmActor } from '../../src/lib/server/activitypub/transport'

const secret = process.env.HEARD_INBOX_SECRET
export const callback = async (message: object) => {
  if (!secret || secret.length < 32) throw Error('Missing callback key')
  return fetch('https://heardme.app/api/activitypub/pilot', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
    body: JSON.stringify(message),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  })
}

type Lookup = { actor: string; headers: Record<string, string> }
async function recent() {
  const response = await callback({ op: 'recent' })
  if (!response.ok) throw Error('Recent actors unavailable')
  const actors: Lookup[] = await response.json()
  const results = await Promise.allSettled(
    actors
      .slice(0, 3)
      .map(({ actor, headers }) => warmActor(pilotActor, actor, new Headers(headers))),
  )
  console.info(
    'Inbox key refresh',
    results.filter((x) => x.status === 'fulfilled').length,
    results.length,
  )
}

type Session = { auth: string; room: string }
let current: Session | undefined
let pending: Promise<Session> | undefined
let nonce: string | undefined
export function sessionPush(input: { session: string; room: string }, auth?: string) {
  if (
    !nonce ||
    input.session !== nonce ||
    !auth?.startsWith('Bearer ') ||
    !input.room?.startsWith('!')
  )
    return false
  current = { auth, room: input.room }
  nonce = undefined
  return true
}
async function prepare() {
  if (current) return current
  pending ??= (async () => {
    nonce = randomUUID()
    const response = await callback({ op: 'session', nonce })
    if (!response.ok || !current) throw Error('No session')
    return current
  })().finally(() => {
    pending = undefined
    nonce = undefined
  })
  return pending
}

export function startDirect() {
  if (!secret) return
  startKeepalive(callback)
  const init = () =>
    prepare()
      .then(() => console.info('Inbox session ready'))
      .catch(() => console.warn('Inbox session deferred'))
  const refresh = () => recent().catch(() => console.warn('Inbox key refresh deferred'))
  void init()
  void refresh()
  setInterval(() => {
    if (!current) void init()
    void refresh()
  }, 100000).unref()
}

// Ordinary read-only service session. A 401 invalidates only the session
// used by this request. Concurrent renewals share the one-time challenge.
export async function workerSession(read: (path: string, auth: string) => Promise<Response>) {
  const session = await prepare()
  return {
    room: session.room,
    read: async (path: string) => {
      const res = await read(path, session.auth)
      if (res.status !== 401) return res
      await res.body?.cancel()
      if (current === session) current = undefined
      const renewed = await prepare()
      if (renewed.room !== session.room) throw Error('Room changed')
      return read(path, renewed.auth)
    },
  }
}

// Resolve lazily after signature verification. Older web deployments
// explicitly supply their service session and must retain that identity.
export function pilotReader(
  room: string,
  read: Parameters<typeof workerSession>[0],
  auth?: string,
) {
  let session: ReturnType<typeof workerSession> | undefined
  return async (path: string) => {
    if (!auth) {
      session ??= workerSession(read)
      const current = await session
      if (current.room !== room) throw Error('Pilot room changed')
      return current.read(path)
    }
    const response = await read(path, auth)
    if (response.status === 401) {
      await response.body?.cancel()
      throw Error('Expired session')
    }
    return response
  }
}

export async function handleDelivery(
  headers: Record<string, string>,
  bytes: Buffer,
  read: (path: string, auth: string) => Promise<Response>,
) {
  const req = new Request(pilotInbox, { method: 'POST', headers })
  return processDirect(req, bytes, {
    lookup: async (id) => {
      const response = await callback({ op: 'lookup', actor: id })
      if (!response.ok) throw Error('Key lookup unavailable')
      const result: Lookup = await response.json()
      if (result.actor !== id) throw Error('Unexpected actor')
      return exchange(id, null, undefined, pilotActor, new Headers(result.headers))
    },
    session: () => workerSession(read),
    forward: async (room) => {
      const response = await callback({
        op: 'delivery',
        headers,
        body: bytes.toString('base64'),
        room,
      })
      await response.body?.cancel()
      return response.status
    },
  })
}
