import { NextResponse, type NextRequest } from 'next/server'
import { handleNotify, type MatrixNotification } from '@/lib/server/push'
import { realPushDeps } from '@/lib/server/push-deps'
import { handleAgentNotify } from '@/lib/server/agent-events'
import { realAgentEventDeps } from '@/lib/server/agent-events-deps'

/** The homeserver calls this for every push. It carries room and event ids only (event_id_only). */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = (await req.json().catch(() => null)) as MatrixNotification | null
  if (!body?.notification || !Array.isArray(body.notification.devices)) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  }
  try {
    const [web, agents] = await Promise.allSettled([
      handleNotify(realPushDeps(), body),
      handleAgentNotify(realAgentEventDeps(), body),
    ])
    if (web.status === 'rejected')
      console.error(
        'browser push notify failed',
        web.reason instanceof Error ? web.reason.message : web.reason,
      )
    if (agents.status === 'rejected')
      console.error(
        'agent event notify failed',
        agents.reason instanceof Error ? agents.reason.message : agents.reason,
      )
    return NextResponse.json({
      rejected: [
        ...new Set([
          ...(web.status === 'fulfilled' ? web.value.rejected : []),
          ...(agents.status === 'fulfilled' ? agents.value.rejected : []),
        ]),
      ],
    })
  } catch (error) {
    console.error('push notify failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ rejected: [] }, { status: 200 })
  }
}
