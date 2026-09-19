import { NextResponse } from 'next/server'
import { wellKnownServer } from '@/lib/server/well-known'

const HOMESERVER_URL = process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? 'http://localhost:6167'

/** Matrix server delegation. Only matters once federation is switched on. */
export function GET(): NextResponse {
  return NextResponse.json(wellKnownServer(HOMESERVER_URL), {
    headers: { 'Cache-Control': 'public, max-age=3600' },
  })
}
