import 'server-only'
import { createHash, createPublicKey, sign, verify } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { Agent, request, type RequestOptions } from 'node:https'
import { z } from 'zod'
import { configuredPeer, peerPost } from './peer-routing'
import { publicAddress } from '../public-address'
import { actor, domain } from './protocol'

export class InvalidActivity extends Error {}
export class FederationHttpError extends Error {
  constructor(readonly status: number) {
    super('Federation HTTP ' + status)
  }
}
export function remoteUrl(value: string) {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new InvalidActivity('Invalid remote URL')
  }
  if (
    value.length > 2048 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    url.hostname === domain ||
    url.href !== value
  )
    throw new InvalidActivity('Invalid remote URL')
  return url
}
function digest(body: Uint8Array) {
  return 'SHA-256=' + createHash('sha256').update(body).digest('base64')
}
function signingString(method: string, url: URL, headers: Headers, names: string[]) {
  return names
    .map((name) => {
      if (name === '(request-target)')
        return '(request-target): ' + method.toLowerCase() + ' ' + url.pathname + url.search
      const value = headers.get(name)
      if (!value || !/^[a-z][a-z0-9-]*$/.test(name))
        throw new InvalidActivity('Missing signed header')
      return name + ': ' + value
    })
    .join('\n')
}
export function signedHeaders(url: URL, key: string, body?: Buffer, keyId = actor + '#main-key') {
  const headers = new Headers({
    host: url.host,
    date: new Date().toUTCString(),
    accept: 'application/activity+json',
  })
  const names = ['(request-target)', 'host', 'date']
  if (body) {
    headers.set('content-type', 'application/activity+json')
    headers.set('digest', digest(body))
    names.push('digest', 'content-type')
  }
  const signature = sign(
    'RSA-SHA256',
    Buffer.from(signingString(body ? 'POST' : 'GET', url, headers, names)),
    key,
  ).toString('base64')
  headers.set(
    'signature',
    `keyId="${keyId}",algorithm="rsa-sha256",headers="${names.join(' ')}",signature="${signature}"`,
  )
  return headers
}

// A reused socket bypasses lookup(), so partition the normal TLS pool by
// the exact freshly validated DNS pin as well as the original hostname.
type PinnedOptions = RequestOptions & { publicPin: string }
class PublicReadAgent extends Agent {
  override getName(options: PinnedOptions) {
    return super.getName(options) + '|' + options.publicPin
  }
}
const readAgent = new PublicReadAgent({
  keepAlive: true,
  maxFreeSockets: 1,
  maxTotalSockets: 48,
  // Consecutive user actions often arrive 20-40 seconds apart. This
  // only retains idle sockets. Each request still has its own 7s limit.
  timeout: 45_000,
})

// Reserve capacity for new destinations even when many peers are idle.
// Never evict a socket in use by a request.
readAgent.on('free', (socket) => {
  const idle = Object.values(readAgent.freeSockets).flat()
  if (idle.length > 24 && idle.includes(socket)) socket.destroy()
})

// Both the actor lookup and delivery use a validated, pinned public IP. Never follow redirects
// with an HTTP signature. The TLS connection still verifies the remote hostname.
export async function exchange(
  id: string,
  key: string | null,
  activity?: object,
  actorId = actor,
  signedRead?: Headers,
): Promise<Buffer> {
  return transmit(id, key, activity, actorId, signedRead)
}

// The web signer supplies only this delivery, never an actor private key.
// Pin DNS afresh and use the same redirect and size policy as local delivery.
export async function sendSigned(id: string, activity: object, headers: Headers) {
  const url = remoteUrl(id)
  const body = Buffer.from(JSON.stringify(activity))
  if (
    headers.get('host') !== url.host ||
    headers.get('digest') !== digest(body) ||
    !headers.has('signature') ||
    headers.get('content-type') !== 'application/activity+json' ||
    !Number.isFinite(Date.parse(headers.get('date') ?? '')) ||
    Math.abs(Date.now() - Date.parse(headers.get('date')!)) > 60_000
  )
    throw new InvalidActivity('Invalid signed delivery')
  return transmit(id, null, activity, actor, undefined, headers)
}

async function transmit(
  id: string,
  key: string | null,
  activity: object | undefined,
  actorId: string,
  signedRead?: Headers,
  signedWrite?: Headers,
) {
  const url = remoteUrl(id)
  const answers = await lookup(url.hostname, { all: true })
  if (!answers.length || answers.some((a) => !publicAddress(a.address)))
    throw new InvalidActivity('Invalid destination')
  const answer = answers[0]!
  const body = activity ? Buffer.from(JSON.stringify(activity)) : undefined
  // Public profile searches must not disclose the reader's signing identity.
  if (key === null && body && !signedWrite) throw new InvalidActivity('Unsigned delivery')
  if (signedRead && (body || signedRead.get('host') !== url.host))
    throw new InvalidActivity('Invalid signed read')
  const headers =
    signedWrite ??
    signedRead ??
    (key === null
      ? new Headers({ accept: 'application/activity+json' })
      : signedHeaders(url, key, body, actorId + '#main-key'))
  if (
    !body &&
    key === null &&
    (url.pathname.startsWith('/api/v1/accounts/') ||
      url.pathname === '/api/v1/statuses' ||
      url.pathname.startsWith('/api/v1/statuses/'))
  )
    headers.set('accept', 'application/json')
  if (!body && key && !signedRead && peerPost(url)) headers.set('x-heard-route', 'direct-v1')
  if (url.pathname === '/.well-known/webfinger' && !body)
    headers.set('accept', 'application/jrd+json, application/json')
  const signal = AbortSignal.timeout(7000)
  const send = (agent: Agent | false): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const options: PinnedOptions = {
        method: body ? 'POST' : 'GET',
        agent,
        family: answer.family,
        publicPin: answer.address,
        lookup: (_h, _o, cb) => cb(null, answer.address, answer.family),
        headers: Object.fromEntries(headers),
        signal,
      }
      const req = request(url, options, (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode > 299) {
          res.destroy()
          reject(new FederationHttpError(res.statusCode ?? 0))
          return
        }
        let size = 0
        const chunks: Buffer[] = []
        res.on('error', reject)
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 256 * 1024) res.destroy(new Error('Federation response too large'))
          else chunks.push(chunk)
        })
        res.on('end', () => resolve(Buffer.concat(chunks)))
      })
      req.once('error', (error: NodeJS.ErrnoException) => {
        // A suspended worker can wake with a half-closed idle connection.
        // Only retry a safe read, once, on the original pin and deadline.
        if (!body && agent && req.reusedSocket && error.code === 'ECONNRESET' && !signal.aborted)
          resolve(send(false))
        else reject(error)
      })
      req.end(body)
    })
  return send(body && !signedWrite ? false : readAgent)
}

const remoteActor = z.object({
  id: z.string(),
  inbox: z.string(),
  publicKey: z.object({
    id: z.string(),
    owner: z.string(),
    publicKeyPem: z.string().max(8192),
  }),
})
// Only for local discussion actions. Never cache a verification result or
// extend the expiry on a hit. A mismatch must resolve the actor again.
type ActorKey = {
  key: ReturnType<typeof createPublicKey>
  keyId: string
  inbox: string
  expires: number
  refreshAttempted?: boolean
}
const actorKeys = new Map<string, ActorKey>()
const pendingKeys = new Map<string, Promise<ActorKey>>()
const keyLifetimeMs = 120_000
let refreshing = 0

// On a persistent VPS a recent, verified exchange with a configured peer
// can renew its public key ahead of expiry. Never extend a key on a hit,
// retry a failed refresh in a loop, or overwrite a foreground rotation.
function refreshPeerKey(
  cached: ActorKey,
  actorId: string,
  localActor: string,
  localKey: string,
  fetchActor: typeof exchange,
) {
  if (
    process.env.HEARD_LOCAL_ONLY !== '0' ||
    !localKey ||
    cached.refreshAttempted ||
    cached.expires - Date.now() > keyLifetimeMs / 2 ||
    refreshing >= 4
  )
    return
  const url = remoteUrl(actorId)
  if (!configuredPeer(url)) return
  cached.refreshAttempted = true
  refreshing++
  void (async () => {
    try {
      const headers = signedHeaders(url, localKey, undefined, localActor + '#main-key')
      await warmActor(localActor, actorId, headers, fetchActor)
    } catch {
      // The foreground read after expiry still runs with full validation.
    } finally {
      refreshing--
    }
  })()
}

function parseKey(actorId: string, bytes: Buffer, requiredId?: string): ActorKey {
  const origin = remoteUrl(actorId).origin
  const remote = remoteActor.parse(JSON.parse(bytes.toString()))
  if (
    remote.id !== actorId ||
    remote.publicKey.owner !== actorId ||
    (requiredId !== undefined && remote.publicKey.id !== requiredId) ||
    new URL(remote.publicKey.id).origin !== origin ||
    remoteUrl(remote.inbox).origin !== origin
  )
    throw new InvalidActivity('Wrong actor or inbox')
  const key = createPublicKey(remote.publicKey.publicKeyPem)
  if (key.asymmetricKeyType !== 'rsa') throw new InvalidActivity('Invalid actor key')
  return {
    key,
    keyId: remote.publicKey.id,
    inbox: remote.inbox,
    expires: Date.now() + keyLifetimeMs,
  }
}

function remember(cacheId: string, resolved: ActorKey) {
  if (actorKeys.size >= 256 && !actorKeys.has(cacheId))
    actorKeys.delete(actorKeys.keys().next().value!)
  actorKeys.set(cacheId, resolved)
}

// Only populate from a new pinned HTTPS actor read. A slower background
// fetch must never replace a key fetched during rotation.
export async function warmActor(local: string, id: string, lookup: Headers, fetchActor = exchange) {
  const cacheId = JSON.stringify([local, id])
  const previous = actorKeys.get(cacheId)
  if (previous && previous.expires > Date.now() + 100_000) return
  const next = parseKey(id, await fetchActor(id, null, undefined, local, lookup))
  if (actorKeys.get(cacheId) === previous) remember(cacheId, next)
}

// Validate cheap request bindings before delegating any network work.
// This does not authenticate the sender. Every delivery still needs verify().
export function signatureEnvelope(
  req: Request,
  bytes: Buffer,
  actorId: string,
  localActor: string,
) {
  const url = new URL(req.url)
  const canonical = new URL(localActor + '/inbox')
  if (url.pathname !== canonical.pathname || url.search || req.headers.get('host') !== domain)
    throw new InvalidActivity('Wrong destination')
  const date = Date.parse(req.headers.get('date') ?? '')
  if (
    !Number.isFinite(date) ||
    Math.abs(Date.now() - date) > 5 * 60_000 ||
    req.headers.get('digest') !== digest(bytes)
  )
    throw new InvalidActivity('Invalid date or digest')
  const params = Object.fromEntries(
    Array.from((req.headers.get('signature') ?? '').matchAll(/([\w-]+)="([^"]*)"/g), (m) => [
      m[1],
      m[2],
    ]),
  )
  const names = (params.headers ?? '').split(' ')
  if (
    !['(request-target)', 'host', 'date', 'digest'].every((n) => names.includes(n)) ||
    !params.keyId ||
    !params.signature ||
    (params.algorithm && !['rsa-sha256', 'hs2019'].includes(params.algorithm.toLowerCase()))
  )
    throw new InvalidActivity('Invalid signature headers')
  const text = signingString('POST', canonical, req.headers, names)
  const origin = remoteUrl(actorId).origin
  return { params, text, origin, names }
}

export async function authenticate(
  req: Request,
  bytes: Buffer,
  actorId: string,
  localKey: string,
  fetchActor = exchange,
  localActor = actor,
  reusePublicKey = false,
  beforeLookup?: () => void,
) {
  const { params, text } = signatureEnvelope(req, bytes, actorId, localActor)
  const cacheId = JSON.stringify([localActor, actorId])
  const cached = actorKeys.get(cacheId)
  const matches = (key: ActorKey['key']) =>
    key.asymmetricKeyType === 'rsa' &&
    verify('RSA-SHA256', Buffer.from(text), key, Buffer.from(params.signature, 'base64'))
  if (
    cached &&
    reusePublicKey &&
    cached.expires > Date.now() &&
    cached.keyId === params.keyId &&
    matches(cached.key)
  ) {
    refreshPeerKey(cached, actorId, localActor, localKey, fetchActor)
    return cached.inbox
  }

  // A rotation can retain the same key ID. Do not use an old key on failure.
  actorKeys.delete(cacheId)
  beforeLookup?.()
  // Coalesce only concurrent discussion reads for the same pair of actors
  // and key ID. Never share the request's signature or its verification.
  const lookupId = JSON.stringify([localActor, actorId, params.keyId])
  const resolveKey = async (): Promise<ActorKey> => {
    return parseKey(
      actorId,
      await fetchActor(actorId, localKey, undefined, localActor),
      params.keyId,
    )
  }
  let lookup = reusePublicKey ? pendingKeys.get(lookupId) : undefined
  if (!lookup) {
    lookup = resolveKey()
    if (reusePublicKey && pendingKeys.size < 256) {
      lookup = lookup.finally(() => {
        pendingKeys.delete(lookupId)
      })
      pendingKeys.set(lookupId, lookup)
    }
  }
  const resolved = await lookup
  if (!matches(resolved.key)) throw new InvalidActivity('Invalid signature')
  if (reusePublicKey) {
    remember(cacheId, resolved)
  }
  return resolved.inbox
}

export async function readActivity(req: Request) {
  const reader = req.body?.getReader()
  if (!reader) throw new InvalidActivity('Missing body')
  const chunks: Buffer[] = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return Buffer.concat(chunks)
    length += value.byteLength
    if (length > 64 * 1024) {
      await reader.cancel()
      throw new InvalidActivity('Activity too large')
    }
    chunks.push(Buffer.from(value))
  }
}

export async function replyRecipient(
  actorId: string,
  key: string,
  fetchActor = exchange,
  local = actor,
) {
  const url = remoteUrl(actorId)
  const data = z
    .object({
      id: z.literal(actorId),
      inbox: z.string(),
      preferredUsername: z.string().regex(/^[\p{L}\p{N}_.-]{1,128}$/u),
    })
    .parse(JSON.parse((await fetchActor(actorId, key, undefined, local)).toString()))
  if (remoteUrl(data.inbox).origin !== url.origin) throw new InvalidActivity('Wrong inbox')
  return { inbox: data.inbox, recipient_name: '@' + data.preferredUsername + '@' + url.host }
}
