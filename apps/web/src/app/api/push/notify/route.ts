import { after } from 'next/server'
import { scheduleWake } from '@/lib/server/grokbot-wake'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { handleNotify, type MatrixNotification } from '@/lib/server/push'
import { realPushDeps } from '@/lib/server/push-deps'
import { realAgentEventDeps } from '@/lib/server/agent-events-deps'
import { handleAgentNotify } from '@/lib/server/agent-events'
import { notificationMetadata } from '@/lib/server/agent-notification'

/** Strip all event content at ingress. Only routing metadata reaches delivery logic. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const parsed = z
    .object({
      notification: z.object({
        room_id: z.string().max(255).optional(),
        sender_display_name: z.string().max(1024).optional(),
        event_id: z.string().max(255).optional(),
        counts: z.object({ unread: z.number().int().nonnegative().optional() }).optional(),
        type: z.string().max(255).optional(),
        user_is_target: z.boolean().optional(),
        content: z.unknown().optional(),
        devices: z
          .array(
            z.object({
              app_id: z.string().max(255),
              pushkey: z.string().max(1024),
              data: z.record(z.string(), z.unknown()).optional(),
              tweaks: z.record(z.string(), z.unknown()).optional(),
            }),
          )
          .max(1000),
      }),
    })
    .safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  const { content, ...notification } = parsed.data.notification
  const body: MatrixNotification = {
    notification: { ...notification, ...notificationMetadata(notification.type, content) },
  }
  try {
    const [web, agents] = await Promise.allSettled([
      handleNotify(realPushDeps(), body),
      handleAgentNotify(
        realAgentEventDeps((event) => scheduleWake(event, after)),
        body,
      ),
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
    if (web.status === 'rejected' || agents.status === 'rejected')
      return NextResponse.json({ error: 'delivery_unavailable' }, { status: 503 })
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
    return NextResponse.json({ error: 'delivery_unavailable' }, { status: 503 })
  }
}
