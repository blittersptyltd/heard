import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  whoIs: vi.fn(),
  rows: [] as Record<string, unknown>[],
  updates: [] as { filters: [string, string, unknown][]; values: Record<string, unknown> }[],
}))
vi.mock('./matrix-auth', () => ({ whoIs: mocks.whoIs }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => {
      const filters: [string, string, unknown][] = []
      let values: Record<string, unknown> | undefined
      const query = {
        select: () => query,
        update: (next: Record<string, unknown>) => {
          values = next
          return query
        },
        eq: (column: string, value: unknown) => (filters.push(['eq', column, value]), query),
        gt: (column: string, value: unknown) => (filters.push(['gt', column, value]), query),
        in: (column: string, value: unknown) => (filters.push(['in', column, value]), query),
        is: (column: string, value: unknown) => (filters.push(['is', column, value]), query),
        order: () => query,
        limit: () => query,
        then: (resolve: (value: unknown) => void) => {
          if (values) mocks.updates.push({ filters, values })
          resolve({ data: values ? null : mocks.rows, error: null })
        },
      }
      return query
    },
  }),
}))
import { GET, POST } from '@/app/api/agents/events/route'

const NOTIFICATION_ID = '7d0f6c2e-1b7a-4c55-9a51-2f7f5d2b9e10'
beforeEach(() => {
  vi.clearAllMocks()
  mocks.whoIs.mockResolvedValue('@ai.kirra:heardme.app')
  mocks.updates.length = 0
  mocks.rows = [
    {
      id: 7,
      notification_id: NOTIFICATION_ID,
      user_id: '@ai.kirra:heardme.app',
      room_id: '!group:heardme.app',
      event_id: '$event',
      unread: 3,
      reason: 'thread',
      room_encrypted: true,
      created_at: '2026-10-28T04:00:00.000Z',
    },
  ]
})

describe('agent event long-poll', () => {
  it('returns the notification envelope with the legacy cursor fields', async () => {
    const response = await GET(new NextRequest('https://heard.test/api/agents/events?after=0'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.cursor).toBe('7')
    expect(body.events).toEqual([
      {
        id: '7',
        notificationId: NOTIFICATION_ID,
        type: 'matrix_event',
        roomId: '!group:heardme.app',
        eventId: '$event',
        unread: 3,
        reason: 'thread',
        encrypted: true,
        createdAt: '2026-10-28T04:00:00.000Z',
      },
    ])
  })

  it('acknowledges by legacy numeric id, as SDK 0.3.11 does', async () => {
    const response = await POST(
      new NextRequest('https://heard.test/api/agents/events', {
        method: 'POST',
        body: JSON.stringify({ ids: [7] }),
      }),
    )
    expect(await response.json()).toEqual({ acknowledged: ['7'] })
    expect(mocks.updates[0]?.filters).toContainEqual(['in', 'id', [7]])
    expect(mocks.updates[0]?.filters).toContainEqual(['eq', 'user_id', '@ai.kirra:heardme.app'])
  })

  it('acknowledges by notification id idempotently', async () => {
    const send = () =>
      POST(
        new NextRequest('https://heard.test/api/agents/events', {
          method: 'POST',
          body: JSON.stringify({ notificationIds: [NOTIFICATION_ID] }),
        }),
      )
    expect(await (await send()).json()).toEqual({
      acknowledged: [],
      acknowledgedNotifications: [NOTIFICATION_ID],
    })
    expect((await send()).status).toBe(200)
    for (const update of mocks.updates) {
      expect(update.filters).toContainEqual(['in', 'notification_id', [NOTIFICATION_ID]])
      // Only unacknowledged rows change, so a retry keeps the first acknowledgement time.
      expect(update.filters).toContainEqual(['is', 'acknowledged_at', null])
    }
  })

  it('rejects empty or malformed acknowledgements', async () => {
    for (const body of [{}, { ids: [] }, { notificationIds: ['not-a-uuid'] }]) {
      const response = await POST(
        new NextRequest('https://heard.test/api/agents/events', {
          method: 'POST',
          body: JSON.stringify(body),
        }),
      )
      expect(response.status).toBe(400)
    }
  })
})
