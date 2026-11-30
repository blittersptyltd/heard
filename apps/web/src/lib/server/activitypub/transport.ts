import 'server-only'
import { createHash, createPublicKey, sign, verify } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { z } from 'zod'
import { publicAddress } from '../link-preview'
import { actor, domain } from './protocol'

export class InvalidActivity extends Error {}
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

// Both the actor lookup and delivery use a validated, pinned public IP. Never follow redirects
// with an HTTP signature. The TLS connection still verifies the remote hostname.
export async function exchange(
  id: string,
  key: string,
  activity?: object,
  actorId = actor,
): Promise<Buffer> {
  const url = remoteUrl(id)
  const answers = await lookup(url.hostname, { all: true })
  if (!answers.length || answers.some((a) => !publicAddress(a.address)))
    throw new InvalidActivity('Invalid destination')
  const answer = answers[0]!
  const body = activity ? Buffer.from(JSON.stringify(activity)) : undefined
  const headers = signedHeaders(url, key, body, actorId + '#main-key')
  if (url.pathname === '/.well-known/webfinger' && !body)
    headers.set('accept', 'application/jrd+json, application/json')
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: body ? 'POST' : 'GET',
        agent: false,
        family: answer.family,
        lookup: (_h, _o, cb) => cb(null, answer.address, answer.family),
        headers: Object.fromEntries(headers),
        signal: AbortSignal.timeout(7000),
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode > 299) {
          res.destroy()
          reject(new Error('Federation HTTP ' + res.statusCode))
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
      },
    )
    req.on('error', reject)
    req.end(body)
  })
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
export async function authenticate(
  req: Request,
  bytes: Buffer,
  actorId: string,
  localKey: string,
  fetchActor = exchange,
  localActor = actor,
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
  const remote = remoteActor.parse(
    JSON.parse((await fetchActor(actorId, localKey, undefined, localActor)).toString()),
  )
  if (
    remote.id !== actorId ||
    remote.publicKey.owner !== actorId ||
    remote.publicKey.id !== params.keyId ||
    new URL(params.keyId).origin !== origin ||
    remoteUrl(remote.inbox).origin !== origin
  )
    throw new InvalidActivity('Wrong actor or inbox')
  const publicKey = createPublicKey(remote.publicKey.publicKeyPem)
  if (
    publicKey.asymmetricKeyType !== 'rsa' ||
    !verify('RSA-SHA256', Buffer.from(text), publicKey, Buffer.from(params.signature, 'base64'))
  )
    throw new InvalidActivity('Invalid signature')
  return remote.inbox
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
