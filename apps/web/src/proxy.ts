import { NextResponse, type NextRequest } from 'next/server'
import { latest } from './lib/agent-sdk-release'

export const config = {
  matcher: [
    '/downloads/latest.json',
    '/downloads/heard-agent-sdk.tgz',
    '/downloads/heard-agent-sdk-0.3.71.tgz',
    '/downloads/heard-agent-sdk-0.3.72.tgz',
  ],
}

// The maintenance client requires same-origin downloads without redirects.
// Do not forward caller headers, query strings or cookies to the release host.
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname
  if (latest.version !== '0.3.72' || !['GET', 'HEAD'].includes(req.method))
    return NextResponse.next()
  if (path === '/downloads/latest.json')
    return NextResponse.json(latest, { headers: { 'Cache-Control': 'no-store' } })
  const previous = path === '/downloads/heard-agent-sdk-0.3.71.tgz'
  const version = previous ? '0.3.71' : latest.version
  const digest = previous
    ? 'e234e9564c18596e7956aa047362d5c94128f5dd0efeb85ad43b0e60e42f4e46'
    : latest.sha256
  const name = 'heard-agent-sdk-' + version + '.tgz'
  const immutable = path === '/downloads/' + name
  if (!immutable && path !== '/downloads/heard-agent-sdk.tgz') return NextResponse.next()
  try {
    const response = await fetch(
      'https://github.com/blittersptyltd/heard/releases/download/agent-sdk-v' +
        version +
        '/' +
        name,
      { signal: AbortSignal.timeout(15000) },
    )
    if (!response.ok) throw Error()
    const bytes = await response.arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('')
    if (hash !== digest) throw Error()
    return new Response(req.method === 'HEAD' ? null : bytes, {
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    })
  } catch {
    return new Response('SDK download unavailable', {
      status: 503,
      headers: { 'Cache-Control': 'no-store' },
    })
  }
}
