import { describe, expect, it, vi } from 'vitest'
import { handleNotify, type PushDeps, type PushSubscriptionRow } from './push'

const sub: PushSubscriptionRow = {
  pushkey: 'k1',
  user_id: '@a:localhost',
  endpoint: 'https://push.example/1',
  p256dh: 'x',
  auth: 'y',
}

function deps(over: Partial<PushDeps> = {}): PushDeps & { sent: unknown[] } {
  const sent: unknown[] = []
  return {
    sent,
    find: vi.fn(async (keys: string[]) => (keys.includes('k1') ? [sub] : [])),
    send: vi.fn(async (_s, payload) => {
      sent.push(payload)
      return 'ok' as const
    }),
    touch: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    ...over,
  }
}

describe('push gateway', () => {
  it('sends ids and a count only, never content', async () => {
    const d = deps()
    const body = {
      notification: {
        room_id: '!r:localhost',
        event_id: '$e',
        counts: { unread: 3 },
        content: { body: 'secret text that must not travel' },
        devices: [{ app_id: 'au.heard.web', pushkey: 'k1' }],
      },
    }
    const out = await handleNotify(d, body as never)
    expect(out.rejected).toEqual([])
    expect(d.sent).toEqual([{ roomId: '!r:localhost', eventId: '$e', unread: 3 }])
    expect(JSON.stringify(d.sent)).not.toContain('secret')
  })

  it('rejects unknown pushkeys and gone subscriptions, ignores other apps', async () => {
    const d = deps({ send: vi.fn(async () => 'gone' as const) })
    const out = await handleNotify(d, {
      notification: {
        devices: [
          { app_id: 'au.heard.web', pushkey: 'k1' },
          { app_id: 'au.heard.web', pushkey: 'nope' },
          { app_id: 'other', pushkey: 'x' },
        ],
      },
    })
    expect(out.rejected.sort()).toEqual(['k1', 'nope'])
    expect(d.remove).toHaveBeenCalledWith('k1')
  })
})
