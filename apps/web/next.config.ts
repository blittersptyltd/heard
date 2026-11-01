import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // The deployment this bundle belongs to, so an open app can tell it is out of date (FreshBuild).
  env: {
    HEARD_BUILD_ID: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || '',
  },
  // The Matrix push gateway path contains a folder Next treats as private (_matrix).
  async rewrites() {
    return [{ source: '/api/push/_matrix/push/v1/notify', destination: '/api/push/notify' }]
  },
}

export default nextConfig
