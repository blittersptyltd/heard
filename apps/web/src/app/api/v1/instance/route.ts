import { federationEnabled } from '@/lib/server/activitypub/store'
import { wellKnownClient } from '@/lib/server/well-known'

export function GET() {
  return Response.json(
    {
      apiVersion: 1,
      apiBase: '/api/v1',
      openapi: '/api/v1/openapi.json',
      serverName: process.env.NEXT_PUBLIC_SERVER_NAME ?? 'localhost',
      matrix: wellKnownClient(process.env.NEXT_PUBLIC_HOMESERVER_URL ?? 'http://localhost:6167'),
      activityPubEnabled: federationEnabled(),
    },
    { headers: { 'Cache-Control': 'public, max-age=60' } },
  )
}
