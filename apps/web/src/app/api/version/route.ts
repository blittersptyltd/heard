import { NextResponse } from 'next/server'
import { runningBuild } from '@/lib/build-id'

export const dynamic = 'force-dynamic'

/** The deployment now serving, so an open app on an older build can reload (see FreshBuild). */
export function GET() {
  return NextResponse.json({ build: runningBuild() }, { headers: { 'Cache-Control': 'no-store' } })
}
