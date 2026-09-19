import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // The Matrix push gateway path contains a folder Next treats as private (_matrix).
  async rewrites() {
    return [{ source: '/api/push/_matrix/push/v1/notify', destination: '/api/push/notify' }]
  },
}

export default nextConfig
