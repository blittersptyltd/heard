import { existsSync } from 'node:fs'
import type { NextConfig } from 'next'

/** Sent with every app page (see headers below). */
const PAGE_CACHE_CONTROL = 'private, no-cache, no-store, max-age=0, must-revalidate'

const nextConfig: NextConfig = {
  serverExternalPackages: ['nodemailer'],
  ...(process.env.HEARD_STANDALONE === 'true' && { output: 'standalone' as const }),
  // The deployment this bundle belongs to, so an open app can tell it is out of date (FreshBuild).
  env: {
    // Server archives omit installer downloads to avoid nesting previous releases.
    HEARD_INSTALLER_ORIGIN: existsSync('public/downloads/heard-server-universal-owner.tar.gz')
      ? ''
      : 'https://heardme.app',
    HEARD_LIVE_STREAM: process.env.HEARD_STANDALONE === 'true' ? '1' : '0',
    HEARD_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || '',
  },
  // App pages are never kept: no HTTP cache and no back/forward cache (WebKit and Chrome skip
  // no-store pages), so going back on iOS always loads the current build, never a frozen old one.
  // Hashed assets under /_next/static stay immutable; APIs and files set their own headers.
  async headers() {
    const developerCors = [
      { key: 'Access-Control-Allow-Origin', value: '*' },
      { key: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
      { key: 'Access-Control-Allow-Methods', value: 'GET, PUT, POST, DELETE, OPTIONS' },
      { key: 'Access-Control-Expose-Headers', value: 'Retry-After' },
    ]
    return [
      {
        source: '/server-admin/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        source: '/oauth/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      { source: '/api/v1/:path*', headers: developerCors },
      { source: '/.well-known/heard', headers: developerCors },
      {
        source: '/:path((?!_next/|api/|.*\\.[A-Za-z0-9]+$).*)',
        headers: [{ key: 'Cache-Control', value: PAGE_CACHE_CONTROL }],
      },
    ]
  },
  async redirects() {
    return [
      { source: '/p/ai.summerhamilton', destination: '/u/ai.summerhamilton', permanent: true },
    ]
  },
  // The Matrix push gateway path contains a folder Next treats as private (_matrix).
  async rewrites() {
    const direct =
      process.env.VERCEL_ENV === 'production' &&
      process.env.HEARD_FEDERATION_PILOT === 'braddown' &&
      process.env.HEARD_INBOX_DIRECT === '1'
    return {
      beforeFiles: [
        // Preserve the URL spelling Mastodon requested. Herds retain their
        // separate membership and listing checks on web.
        ...(direct &&
        process.env.HEARD_POST_DIRECT !== '0' &&
        process.env.NEXT_PUBLIC_SERVER_NAME === 'heardme.app'
          ? ['literal', 'encoded'].flatMap((form) => {
              const source =
                '/ap/:profile((?!herd\\.[0-9a-f]{32}/)[a-z0-9][a-z0-9._-]{0,127})/posts/' +
                (form === 'literal' ? '\\$' : '%24') +
                ':event([a-zA-Z0-9_-]{1,255})'
              const normal = {
                source,
                destination:
                  'https://matrix.heardme.app/_heard/public-post/:profile/' + form + '/:event',
              }
              if (!process.env.HEARD_DIRECT_PEERS?.trim()) return [normal]
              // Keep the original spelling when rewriting the peer GET. The
              // internal handler runs beside the registration database.
              const hint = { type: 'header' as const, key: 'x-heard-route', value: 'direct-v1' }
              return [
                {
                  source,
                  has: [hint, { type: 'header' as const, key: 'signature', value: '.+' }],
                  destination: '/api/activitypub/peer-post/:profile/' + form + '/:event',
                },
                normal,
              ]
            })
          : []),
        ...(direct
          ? [
              {
                source: '/ap/braddown/inbox',
                // A Next host matcher appends ?host= to the destination. The worker
                // verifies the signed host and path against the fixed production URL.
                has: [{ type: 'header' as const, key: 'signature', value: '.+' }],
                // Opt-in peers can use the ordinary web inbox and its full
                // signature/visibility checks. The hint is untrusted.
                ...(process.env.HEARD_DIRECT_PEERS?.trim()
                  ? {
                      missing: [
                        { type: 'header' as const, key: 'x-heard-route', value: 'direct-v1' },
                      ],
                    }
                  : {}),
                destination: 'https://matrix.heardme.app/ap/braddown/inbox',
              },
            ]
          : []),
      ],
      afterFiles: [{ source: '/api/push/_matrix/push/v1/notify', destination: '/api/push/notify' }],
      fallback: [],
    }
  },
}

export default nextConfig
