import 'server-only'
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import type { MatrixNotification } from './push'

export interface AgentEventSubscription {
  pushkey: string
  userId: string
  webhookUrl: string | null
  webhookSecret: string | null
}

export interface AgentEvent {
  id: number
  userId: string
  roomId: string | null
  eventId: string | null
  unread: number
  createdAt: string
}

export interface AgentEventDeps {
  findSubscriptions(pushkeys: string[]): Promise<AgentEventSubscription[]>
  enqueue(
    userId: string,
    event: Pick<AgentEvent, 'roomId' | 'eventId' | 'unread'>,
  ): Promise<AgentEvent & { deliverable: boolean }>
  deliver(
    webhookUrl: string,
    payload: string,
    signature: string,
    eventId: string,
  ): Promise<'ok' | 'error'>
  markDelivered(id: number): Promise<void>
  markFailed(id: number): Promise<void>
  touch(pushkey: string): Promise<void>
}

export function signAgentEvent(secret: string, payload: string): string {
  return `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`
}

export function webhookUrl(input: string): string {
  if (input.length > 2048) throw new Error('unsupported_webhook_url')
  const url = new URL(input.trim())
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    isIP(url.hostname) ||
    url.hostname === 'localhost' ||
    !url.hostname.includes('.')
  )
    throw new Error('unsupported_webhook_url')
  url.hash = ''
  return url.href
}

export function agentWebhookPayload(event: AgentEvent): string {
  return JSON.stringify({
    id: String(event.id),
    type: 'matrix_event',
    roomId: event.roomId,
    eventId: event.eventId,
    unread: event.unread,
    createdAt: event.createdAt,
  })
}

export async function handleAgentNotify(
  deps: AgentEventDeps,
  body: MatrixNotification,
): Promise<{ rejected: string[] }> {
  const devices = body.notification.devices.filter((device) => device.app_id === 'au.heard.agent')
  if (!devices.length) return { rejected: [] }
  const subscriptions = await deps.findSubscriptions(devices.map((device) => device.pushkey))
  const rejected: string[] = []
  for (const device of devices) {
    const subscription = subscriptions.find((entry) => entry.pushkey === device.pushkey)
    if (!subscription) {
      rejected.push(device.pushkey)
      continue
    }
    const event = await deps.enqueue(subscription.userId, {
      roomId: body.notification.room_id ?? null,
      eventId: body.notification.event_id ?? null,
      unread: body.notification.counts?.unread ?? 0,
    })
    await deps.touch(device.pushkey)
    if (!event.deliverable || !subscription.webhookUrl || !subscription.webhookSecret) continue
    const payload = agentWebhookPayload(event)
    const outcome = await deps.deliver(
      subscription.webhookUrl,
      payload,
      signAgentEvent(subscription.webhookSecret, payload),
      String(event.id),
    )
    if (outcome === 'ok') await deps.markDelivered(event.id)
    else await deps.markFailed(event.id)
  }
  return { rejected }
}
