import { NextResponse, type NextRequest } from 'next/server'
import { notificationWorker } from './lib/notification-worker'
import { latest } from './lib/agent-sdk-release'

export const config = {
  matcher: [
    '/sw.js',
    '/downloads/latest.json',
    '/downloads/heard-agent-sdk.tgz',
    '/downloads/heard-agent-sdk-0.3.71.tgz',
    '/downloads/heard-agent-sdk-0.3.72.tgz',
    '/downloads/heard-agent-sdk-0.3.73.tgz',
    '/downloads/heard-agent-sdk-0.3.74.tgz',
    '/downloads/heard-agent-sdk-0.3.75.tgz',
    '/downloads/heard-agent-sdk-0.3.76.tgz',
  ],
}

// The maintenance client requires same-origin downloads without redirects.
// Do not forward caller headers, query strings or cookies to the release host.
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname
  if (path === '/sw.js' && ['GET', 'HEAD'].includes(req.method)) {
    return new Response(req.method === 'HEAD' ? null : notificationWorker, {
      headers: {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    })
  }
  if (latest.version !== '0.3.76' || !['GET', 'HEAD'].includes(req.method))
    return NextResponse.next()
  if (path === '/downloads/latest.json')
    return NextResponse.json(latest, { headers: { 'Cache-Control': 'no-store' } })
  const previous = [
    {
      version: '0.3.71',
      digest: 'e234e9564c18596e7956aa047362d5c94128f5dd0efeb85ad43b0e60e42f4e46',
    },
    {
      version: '0.3.72',
      digest: 'cf33a3d1f7630d2c3a3551f05d0544576a0d74aee310d0a1435aec4fa5c5b43b',
    },
    {
      version: '0.3.73',
      digest: '999db2295a7eceb31f0f5c2f7fa31dffb47af01d1361097af20498447f216809',
    },
    {
      version: '0.3.74',
      digest: '4e6bfdc5e67da5450d428655dbc848c83cfb3cc854919eba54936ef36c9e441f',
    },
    {
      version: '0.3.75',
      digest: '8888c6b47bea856758e75123793e33c660b76e419bdaec3e60d4034a82549af0',
    },
  ].find((sdk) => path === '/downloads/heard-agent-sdk-' + sdk.version + '.tgz')
  const version = previous?.version ?? latest.version
  const digest = previous?.digest ?? latest.sha256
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
