import { NextResponse } from 'next/server'
import { wellKnownClient } from '@/lib/server/well-known'

const HOMESERVER_URL = process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? 'http://localhost:6167'

/** Matrix client delegation. Any origin may read it; clients fetch it before login. */
export function GET(): NextResponse {
  return NextResponse.json(wellKnownClient(HOMESERVER_URL), {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=3600',
    },
  })
}
