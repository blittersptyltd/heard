import type { NextConfig } from 'next'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js'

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
    return [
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

export default function config(phase: string): NextConfig {
  // Protect existing deployments during the transition to a separately installed profile provider.
  if (
    phase === PHASE_PRODUCTION_BUILD &&
    process.env.LIVEN_PROFILE_LINK_ENABLED === 'true' &&
    !existsSync(join(process.cwd(), 'src/app/api/liven/profile-link/callback/route.ts'))
  ) {
    throw new Error(
      'Liven is enabled. Assemble the profile plugin before building this deployment.',
    )
  }
  return nextConfig
}
