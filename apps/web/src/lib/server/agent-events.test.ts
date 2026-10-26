import { createHmac } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { handleAgentNotify, signAgentEvent, webhookUrl, type AgentEventDeps } from './agent-events'

function setup(outcome: 'ok' | 'error' = 'ok') {
  const deps: AgentEventDeps = {
    findSubscriptions: vi.fn(async () => [
      {
        pushkey: 'agent-push',
        userId: '@ai.kirra:heardme.app',
        webhookUrl: 'https://agent.example/heard',
        webhookSecret: 'secret',
      },
    ]),
    enqueue: vi.fn(async (_userId, event) => ({
      id: 42,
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
      type: 'matrix_event',
      roomId: '!dm:heardme.app',
      eventId: '$event',
      unread: 2,
      createdAt: '2026-10-26T07:00:00.000Z',
    })
    expect(deps.deliver).toHaveBeenCalledWith(
      'https://agent.example/heard',
      payload,
      `sha256=${createHmac('sha256', 'secret').update(payload).digest('hex')}`,
      '42',
    )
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
        webhookSecret: 'secret',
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
      userId: '@ai.kirra:heardme.app',
      roomId: '!dm:heardme.app',
      eventId: '$event',
      unread: 2,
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
})
