import type { NextConfig } from 'next'

/** Sent with every app page (see headers below). */
const PAGE_CACHE_CONTROL = 'private, no-cache, no-store, max-age=0, must-revalidate'

const nextConfig: NextConfig = {
  ...(process.env.HEARD_STANDALONE === 'true' && { output: 'standalone' as const }),
  // The deployment this bundle belongs to, so an open app can tell it is out of date (FreshBuild).
  env: {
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
    return [{ source: '/api/push/_matrix/push/v1/notify', destination: '/api/push/notify' }]
  },
}

export default nextConfig
