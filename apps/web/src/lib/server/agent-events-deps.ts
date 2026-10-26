import 'server-only'
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import {
  agentWebhookPayload,
  signAgentEvent,
  webhookUrl,
  type AgentEventDeps,
} from './agent-events'
import { publicAddress } from './link-preview'
import { createAdminClient } from './supabase-admin'
import { decryptSecret } from './secrets'

export async function postAgentWebhook(
  input: string,
  payload: string,
  signature: string,
  eventId: string,
): Promise<'ok' | 'error'> {
  try {
    const url = new URL(webhookUrl(input))
    const addresses = await lookup(url.hostname, { all: true })
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
      return 'error'
    const address = addresses[0]!
    return await new Promise<'ok' | 'error'>((resolve) => {
      const req = request(
        url,
        {
          method: 'POST',
          agent: false,
          family: address.family,
          lookup: (_hostname, _options, callback) =>
            callback(null, address.address, address.family),
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
            'User-Agent': 'heard-agent-events/1.0',
            'X-Heard-Signature': signature,
            'X-Heard-Event-Id': eventId,
          },
        },
        (response) => {
          response.resume()
          resolve(
            (response.statusCode ?? 0) >= 200 && (response.statusCode ?? 0) < 300 ? 'ok' : 'error',
          )
        },
      )
      const timer = setTimeout(() => req.destroy(new Error('webhook_timeout')), 5000)
      req.on('close', () => clearTimeout(timer))
      req.on('error', () => resolve('error'))
      req.end(payload)
    })
  } catch {
    return 'error'
  }
}

export function realAgentEventDeps(): AgentEventDeps {
  const db = createAdminClient()
  return {
    async findSubscriptions(pushkeys) {
      const { data, error } = await db
        .from('agent_event_subscriptions')
        .select('pushkey,user_id,webhook_url,webhook_secret')
        .in('pushkey', pushkeys)
      if (error) throw new Error('Could not read agent event subscriptions.')
      return (data ?? []).map((row) => ({
        pushkey: row.pushkey as string,
        userId: row.user_id as string,
        webhookUrl: (row.webhook_url as string | null) ?? null,
        webhookSecret: row.webhook_secret ? decryptSecret(row.webhook_secret as string) : null,
      }))
    },
    async enqueue(userId, event) {
      const eventKey = createHash('sha256')
        .update(JSON.stringify([userId, event.roomId, event.eventId]))
        .digest('hex')
      const { data, error } = await db
        .from('agent_events')
        .upsert(
          {
            event_key: eventKey,
            user_id: userId,
            room_id: event.roomId,
            event_id: event.eventId,
            unread: event.unread,
          },
          { onConflict: 'event_key', ignoreDuplicates: false },
        )
        .select(
          'id,user_id,room_id,event_id,unread,created_at,attempts,delivered_at,acknowledged_at',
        )
        .single()
      if (error || !data) throw new Error('Could not queue agent event.')
      return {
        id: Number(data.id),
        userId: data.user_id as string,
        roomId: (data.room_id as string | null) ?? null,
        eventId: (data.event_id as string | null) ?? null,
        unread: Number(data.unread),
        createdAt: data.created_at as string,
        deliverable:
          Number(data.attempts ?? 0) === 0 && !data.delivered_at && !data.acknowledged_at,
      }
    },
    deliver: postAgentWebhook,
    async markDelivered(id) {
      const { error } = await db
        .from('agent_events')
        .update({ delivered_at: new Date().toISOString(), next_attempt_at: null })
        .eq('id', id)
      if (error) throw new Error('Could not mark agent event delivered.')
    },
    async markFailed(id) {
      const { data } = await db.from('agent_events').select('attempts').eq('id', id).single()
      const attempts = Number(data?.attempts ?? 0) + 1
      const delay = Math.min(3600, 60 * 2 ** Math.min(attempts - 1, 6))
      const { error } = await db
        .from('agent_events')
        .update({ attempts, next_attempt_at: new Date(Date.now() + delay * 1000).toISOString() })
        .eq('id', id)
      if (error) throw new Error('Could not schedule agent event retry.')
    },
    async touch(pushkey) {
      await db
        .from('agent_event_subscriptions')
        .update({ last_used: new Date().toISOString() })
        .eq('pushkey', pushkey)
    },
  }
}

export async function retryAgentEvents(): Promise<number> {
  const db = createAdminClient()
  const now = new Date().toISOString()
  const { data, error } = await db
    .from('agent_events')
    .select('id,user_id,room_id,event_id,unread,created_at')
    .is('delivered_at', null)
    .is('acknowledged_at', null)
    .lte('next_attempt_at', now)
    .order('next_attempt_at')
    .limit(50)
  if (error) throw new Error('Could not load agent event retries.')
  const deps = realAgentEventDeps()
  let delivered = 0
  for (const row of data ?? []) {
    const { data: subscription } = await db
      .from('agent_event_subscriptions')
      .select('webhook_url,webhook_secret')
      .eq('user_id', row.user_id)
      .maybeSingle()
    if (!subscription?.webhook_url || !subscription.webhook_secret) continue
    const event = {
      id: Number(row.id),
      userId: row.user_id as string,
      roomId: (row.room_id as string | null) ?? null,
      eventId: (row.event_id as string | null) ?? null,
      unread: Number(row.unread),
      createdAt: row.created_at as string,
    }
    const payload = agentWebhookPayload(event)
    const outcome = await postAgentWebhook(
      subscription.webhook_url as string,
      payload,
      signAgentEvent(decryptSecret(subscription.webhook_secret as string), payload),
      String(event.id),
    )
    if (outcome === 'ok') {
      await deps.markDelivered(event.id)
      delivered += 1
    } else await deps.markFailed(event.id)
  }
  return delivered
}
