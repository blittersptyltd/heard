import 'server-only'
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import type { MatrixNotification } from './push'
import {
  NOTIFICATION_REASONS,
  notificationReason,
  type NotificationReason,
} from './agent-notification'

export { NOTIFICATION_REASONS, type NotificationReason }

export interface AgentEventSubscription {
  pushkey: string
  userId: string
  webhookUrl: string | null
  webhookSecret: string | null
}

export interface AgentEvent {
  /** Legacy numeric cursor, kept for SDK 0.3.11 consumers. */
  id: number
  /** Stable for every retry of the same wake-up: use it to deduplicate. */
  notificationId: string
  userId: string
  roomId: string | null
  eventId: string | null
  unread: number
  reason: NotificationReason
  /** False for an unencrypted event, true for ciphertext, null when the server could not tell. */
  encrypted: boolean | null
  createdAt: string
}

/** Columns every envelope reader selects from agent_events. */
export const AGENT_EVENT_COLUMNS =
  'id,notification_id,user_id,room_id,event_id,unread,reason,room_encrypted,created_at'

/** Map an agent_events row, tolerating rows written before the envelope migration. */
export function agentEventFromRow(row: Record<string, unknown>): AgentEvent {
  const reason = NOTIFICATION_REASONS.find((value) => value === row.reason) ?? 'activity'
  return {
    id: Number(row.id),
    notificationId: String(row.notification_id ?? ''),
    userId: String(row.user_id ?? ''),
    roomId: (row.room_id as string | null | undefined) ?? null,
    eventId: (row.event_id as string | null | undefined) ?? null,
    unread: Number(row.unread ?? 0),
    reason,
    encrypted: typeof row.room_encrypted === 'boolean' ? row.room_encrypted : null,
    createdAt: String(row.created_at ?? ''),
  }
}

/**
 * The wake-up envelope shared by long-poll and webhooks. Identifiers and server-visible
 * reason only: never message text, so encrypted rooms stay private. The agent fetches and
 * decrypts the event itself and confirms mentions locally.
 */
export function agentEventEnvelope(event: AgentEvent) {
  return {
    id: String(event.id),
    notificationId: event.notificationId,
    type: 'matrix_event' as const,
    roomId: event.roomId,
    eventId: event.eventId,
    unread: event.unread,
    reason: event.reason,
    encrypted: event.encrypted,
    createdAt: event.createdAt,
  }
}

export interface AgentEventDeps {
  findSubscriptions(pushkeys: string[]): Promise<AgentEventSubscription[]>
  enqueue(
    userId: string,
    event: Pick<AgentEvent, 'roomId' | 'eventId' | 'unread' | 'reason' | 'encrypted'>,
  ): Promise<AgentEvent & { deliverable: boolean }>
  deliver(
    webhookUrl: string,
    payload: string,
    headers: AgentWebhookHeaders,
  ): Promise<'ok' | 'error'>
  markDelivered(id: number): Promise<void>
  markFailed(id: number): Promise<void>
  touch(pushkey: string): Promise<void>
}

/** Legacy X-Heard-Signature: hex HMAC-SHA256 of the body with the secret's text as key. */
export function signAgentEvent(secret: string, payload: string): string {
  return `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`
}

export interface AgentWebhookHeaders {
  'X-Heard-Signature': string
  /** Legacy numeric id, as SDK 0.3.11 documented it. */
  'X-Heard-Event-Id': string
  'X-Heard-Notification-Id': string
  'webhook-id': string
  'webhook-timestamp': string
  'webhook-signature': string
}

/**
 * Standard Webhooks signature (https://www.standardwebhooks.com): base64 HMAC-SHA256 over
 * `${id}.${timestamp}.${body}`, keyed with the base64url-decoded webhook secret.
 */
export function standardWebhookSignature(
  secret: string,
  id: string,
  timestamp: number,
  payload: string,
): string {
  const key = Buffer.from(secret, 'base64url')
  return `v1,${createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64')}`
}

/** Body and headers for one delivery attempt. Retries reuse the same id and body. */
export function agentWebhookRequest(
  event: AgentEvent,
  secret: string,
  now: number = Date.now(),
): { payload: string; headers: AgentWebhookHeaders } {
  const payload = agentWebhookPayload(event)
  const timestamp = Math.floor(now / 1000)
  return {
    payload,
    headers: {
      'X-Heard-Signature': signAgentEvent(secret, payload),
      'X-Heard-Event-Id': String(event.id),
      'X-Heard-Notification-Id': event.notificationId,
      'webhook-id': event.notificationId,
      'webhook-timestamp': String(timestamp),
      'webhook-signature': standardWebhookSignature(
        secret,
        event.notificationId,
        timestamp,
        payload,
      ),
    },
  }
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
  return JSON.stringify(agentEventEnvelope(event))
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
      ...notificationReason(subscription.userId, body.notification),
    })
    await deps.touch(device.pushkey)
    if (!event.deliverable || !subscription.webhookUrl || !subscription.webhookSecret) continue
    const { payload, headers } = agentWebhookRequest(event, subscription.webhookSecret)
    const outcome = await deps.deliver(subscription.webhookUrl, payload, headers)
    if (outcome === 'ok') await deps.markDelivered(event.id)
    else await deps.markFailed(event.id)
  }
  return { rejected }
}
