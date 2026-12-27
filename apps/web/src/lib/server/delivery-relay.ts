import 'server-only'
import { isIP } from 'node:net'
import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { publicAddress } from './public-address'

export function relayUrl(value: string) {
  const url = new URL(value)
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    isIP(url.hostname) ||
    !url.hostname.includes('.') ||
    !/^[a-z0-9.-]+$/.test(url.hostname)
  )
    throw Error('invalid_relay')
  return url
}

// A relay receives private invitations and codes. Pin a validated public address
// for every request, verify the original TLS host, and never follow redirects.
export async function postRelay(endpoint: string, token: string, payload: object, id: string) {
  const url = relayUrl(endpoint)
  const signal = AbortSignal.timeout(15000)
  const addresses = await lookup(url.hostname, { all: true })
  const target = addresses[0]
  if (!target || addresses.some((a) => !publicAddress(a.address))) throw Error('invalid_relay')
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        signal,
        method: 'POST',
        family: target.family,
        lookup: (_host, _options, done) => done(null, target.address, target.family),
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token,
          'Idempotency-Key': id,
        },
      },
      (res) => {
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', reject)
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 16384) res.destroy(Error('response_limit'))
          else chunks.push(chunk)
        })
        res.on('end', () => {
          const status = res.statusCode ?? 502
          if (status < 200 || status > 599) return reject(Error('invalid_status'))
          resolve(
            new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), {
              status,
              headers: { 'Content-Type': res.headers['content-type'] ?? '' },
            }),
          )
        })
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(payload))
  })
}
