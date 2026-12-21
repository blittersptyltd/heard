import { dispatchWakes } from '@/lib/server/grokbot-wake'
import { NextResponse, type NextRequest } from 'next/server'
import { retryAgentEvents } from '@/lib/server/agent-events-deps'
import { serverEnv } from '@/lib/server/env'

export async function GET(req: NextRequest): Promise<Response> {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const [delivered] = await Promise.all([
      retryAgentEvents(),
      dispatchWakes(null).catch(() => console.error('GrokBot wake sweep failed')),
    ])
    return NextResponse.json({ delivered })
  } catch (error) {
    console.error('agent event retry failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'retry_failed' }, { status: 503 })
  }
}
