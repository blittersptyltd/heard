import { NextResponse, type NextRequest } from 'next/server'
import { retryAgentEvents } from '@/lib/server/agent-events-deps'
import { serverEnv } from '@/lib/server/env'

export async function GET(req: NextRequest): Promise<Response> {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    return NextResponse.json({ delivered: await retryAgentEvents() })
  } catch (error) {
    console.error('agent event retry failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'retry_failed' }, { status: 503 })
  }
}
