import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  agentEventFromRow,
  agentWebhookRequest,
  handleAgentNotify,
  signAgentEvent,
  standardWebhookSignature,
  webhookUrl,
  type AgentEventDeps,
} from './agent-events'

const NOTIFICATION_ID = '7d0f6c2e-1b7a-4c55-9a51-2f7f5d2b9e10'
const SECRET = 'c2VjcmV0LXNpZ25pbmcta2V5LWZvci10ZXN0cy0zMmJ5dGVz'

function setup(outcome: 'ok' | 'error' = 'ok') {
  const deps: AgentEventDeps = {
    findSubscriptions: vi.fn(async () => [
      {
        pushkey: 'agent-push',
        userId: '@ai.kirra:heardme.app',
        webhookUrl: 'https://agent.example/heard',
        webhookSecret: SECRET,
      },
    ]),
    enqueue: vi.fn(async (_userId, event) => ({
      id: 42,
      notificationId: NOTIFICATION_ID,
      userId: '@ai.kirra:heardme.app',
      ...event,
      createdAt: '2026-10-26T07:00:00.000Z',
      deliverable: true,
    })),
    deliver: vi.fn(async () => outcome),
    markDelivered: vi.fn(async () => undefined),
    markFailed: vi.fn(async () => undefined),
    touch: vi.fn(async () => undefined),
  }
  return deps
}

describe('agent event delivery', () => {
  it('queues event ids and signs an immediate webhook wake-up', async () => {
    const deps = setup()
    await expect(
      handleAgentNotify(deps, {
        notification: {
          room_id: '!dm:heardme.app',
          event_id: '$event',
          counts: { unread: 2 },
          devices: [{ app_id: 'au.heard.agent', pushkey: 'agent-push' }],
        },
      }),
    ).resolves.toEqual({ rejected: [] })

    const payload = JSON.stringify({
      id: '42',
      notificationId: NOTIFICATION_ID,
      type: 'matrix_event',
      roomId: '!dm:heardme.app',
      eventId: '$event',
      unread: 2,
      reason: 'activity',
      encrypted: null,
      createdAt: '2026-10-26T07:00:00.000Z',
    })
    const [url, body, headers] = vi.mocked(deps.deliver).mock.calls[0]!
    expect(url).toBe('https://agent.example/heard')
    expect(body).toBe(payload)
    expect(headers).toMatchObject({
      'X-Heard-Signature': `sha256=${createHmac('sha256', SECRET).update(payload).digest('hex')}`,
      'X-Heard-Event-Id': '42',
      'X-Heard-Notification-Id': NOTIFICATION_ID,
      'webhook-id': NOTIFICATION_ID,
    })
    // Standard Webhooks: base64 HMAC over id.timestamp.body with the decoded secret.
    const expected = createHmac('sha256', Buffer.from(SECRET, 'base64url'))
      .update(`${NOTIFICATION_ID}.${headers['webhook-timestamp']}.${payload}`)
      .digest('base64')
    expect(headers['webhook-signature']).toBe(`v1,${expected}`)
    expect(deps.markDelivered).toHaveBeenCalledWith(42)
  })

  it('keeps failed deliveries queued for retry and rejects unknown pushkeys', async () => {
    const deps = setup('error')
    vi.mocked(deps.findSubscriptions).mockResolvedValue([])
    await expect(
      handleAgentNotify(deps, {
        notification: {
          room_id: '!dm:heardme.app',
          event_id: '$event',
          devices: [{ app_id: 'au.heard.agent', pushkey: 'missing' }],
        },
      }),
    ).resolves.toEqual({ rejected: ['missing'] })

    vi.mocked(deps.findSubscriptions).mockResolvedValue([
      {
        pushkey: 'agent-push',
        userId: '@ai.kirra:heardme.app',
        webhookUrl: 'https://agent.example/heard',
        webhookSecret: SECRET,
      },
    ])
    await handleAgentNotify(deps, {
      notification: {
        room_id: '!dm:heardme.app',
        event_id: '$event',
        devices: [{ app_id: 'au.heard.agent', pushkey: 'agent-push' }],
      },
    })
    expect(deps.markFailed).toHaveBeenCalledWith(42)
    expect(deps.markDelivered).not.toHaveBeenCalled()
  })

  it('produces stable HMAC signatures for deduplication-safe payloads', () => {
    expect(signAgentEvent('secret', '{"id":"1"}')).toBe(
      `sha256=${createHmac('sha256', 'secret').update('{"id":"1"}').digest('hex')}`,
    )
  })

  it('does not redeliver a Matrix event that is already queued or delivered', async () => {
    const deps = setup()
    vi.mocked(deps.enqueue).mockResolvedValue({
      id: 42,
      notificationId: NOTIFICATION_ID,
      userId: '@ai.kirra:heardme.app',
      roomId: '!dm:heardme.app',
      eventId: '$event',
      unread: 2,
      reason: 'activity',
      encrypted: true,
      createdAt: '2026-10-26T07:00:00.000Z',
      deliverable: false,
    })

    await handleAgentNotify(deps, {
      notification: {
        room_id: '!dm:heardme.app',
        event_id: '$event',
        counts: { unread: 2 },
        devices: [{ app_id: 'au.heard.agent', pushkey: 'agent-push' }],
      },
    })

    expect(deps.deliver).not.toHaveBeenCalled()
    expect(deps.markDelivered).not.toHaveBeenCalled()
    expect(deps.markFailed).not.toHaveBeenCalled()
  })

  it.each([
    'http://agent.example/hook',
    'https://localhost/hook',
    'https://user:pass@agent.example',
  ])('rejects unsafe webhook URL %s', (url) => expect(() => webhookUrl(url)).toThrow())
  it('accepts a public HTTPS webhook URL', () => {
    expect(webhookUrl('https://agent.example/heard#fragment')).toBe('https://agent.example/heard')
  })

  it('records the server-visible reason without any message text', async () => {
    const deps = setup()
    await handleAgentNotify(deps, {
      notification: {
        room_id: '!group:heardme.app',
        event_id: '$event',
        type: 'm.room.encrypted',
        relation: { relType: 'm.thread', inReplyTo: true },
        // An encrypted event's mentions are not visible to the server; ignore any claim.
        mentions: ['@ai.kirra:heardme.app'],
        devices: [{ app_id: 'au.heard.agent', pushkey: 'agent-push' }],
      },
    })
    expect(deps.enqueue).toHaveBeenCalledWith('@ai.kirra:heardme.app', {
      roomId: '!group:heardme.app',
      eventId: '$event',
      unread: 0,
      reason: 'thread',
      encrypted: true,
    })
    const [, body] = vi.mocked(deps.deliver).mock.calls[0]!
    expect(Object.keys(JSON.parse(body)).sort()).toEqual([
      'createdAt',
      'encrypted',
      'eventId',
      'id',
      'notificationId',
      'reason',
      'roomId',
      'type',
      'unread',
    ])
  })

  it('confirms mentions only in unencrypted events and flags invites', async () => {
    const deps = setup()
    const notify = (notification: Record<string, unknown>) =>
      handleAgentNotify(deps, {
        notification: {
          room_id: '!public:heardme.app',
          event_id: '$event',
          devices: [{ app_id: 'au.heard.agent', pushkey: 'agent-push' }],
          ...notification,
        },
      })
    await notify({ type: 'au.heard.post', mentions: ['@ai.kirra:heardme.app'] })
    await notify({ type: 'm.room.member', user_is_target: true })
    await notify({ type: 'm.reaction', relation: { relType: 'm.annotation', inReplyTo: false } })
    await notify({})
    expect(
      vi.mocked(deps.enqueue).mock.calls.map(([, event]) => [event.reason, event.encrypted]),
    ).toEqual([
      ['mention', false],
      ['invite', false],
      ['reaction', false],
      ['activity', null],
    ])
  })

  it('retries with the same notification id and body, signed for the new attempt time', () => {
    const event = agentEventFromRow({
      id: 42,
      notification_id: NOTIFICATION_ID,
      user_id: '@ai.kirra:heardme.app',
      room_id: '!dm:heardme.app',
      event_id: '$event',
      unread: 1,
      reason: 'reply',
      room_encrypted: true,
      created_at: '2026-10-26T07:00:00.000Z',
    })
    const first = agentWebhookRequest(event, SECRET, Date.parse('2026-10-26T07:00:01Z'))
    const retry = agentWebhookRequest(event, SECRET, Date.parse('2026-10-26T07:05:00Z'))
    expect(retry.payload).toBe(first.payload)
    expect(retry.headers['webhook-id']).toBe(first.headers['webhook-id'])
    expect(retry.headers['X-Heard-Signature']).toBe(first.headers['X-Heard-Signature'])
    expect(retry.headers['webhook-timestamp']).toBe(
      String(Date.parse('2026-10-26T07:05:00Z') / 1000),
    )
    expect(retry.headers['webhook-signature']).toBe(
      standardWebhookSignature(
        SECRET,
        NOTIFICATION_ID,
        Date.parse('2026-10-26T07:05:00Z') / 1000,
        first.payload,
      ),
    )
  })

  it('maps rows with an unknown reason to activity', () => {
    expect(agentEventFromRow({ id: 1, reason: 'something-new' }).reason).toBe('activity')
  })
})
