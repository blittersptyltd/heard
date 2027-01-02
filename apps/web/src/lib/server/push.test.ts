import { describe, expect, it, vi } from 'vitest'
import {
  handleNotify,
  type PushDeps,
  type PushSubscriptionRow,
  type MatrixNotification,
} from './push'
import { DEFAULT_PUSH_PREFERENCES } from '../push-preferences'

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
    find: vi.fn(async (keys) => (keys.includes('k1') ? [sub] : [])),
    preferences: vi.fn(async () => DEFAULT_PUSH_PREFERENCES),
    claim: vi.fn(async () => 'claimed' as const),
    complete: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
    send: vi.fn(async (_s, payload) => {
      sent.push(payload)
      return 'ok' as const
    }),
    touch: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    ...over,
  }
}
function notification(kind: 'dm' | 'comment' | 'like' = 'dm'): MatrixNotification {
  return {
    notification: {
      room_id: '!r:localhost',
      event_id: '$e',
      counts: { unread: 7 },
      devices: [
        {
          app_id: 'au.heard.web',
          pushkey: 'k1',
          tweaks: {
            'au.heard.context': {
              kind,
              title: kind === 'dm' ? 'Kirra Walsh' : 'New activity',
              href: kind === 'dm' ? '/dm/!r%3Alocalhost' : '/u/alice?post=%24post',
            },
          },
        },
      ],
    },
  }
}

describe('classified push gateway', () => {
  it('sends a contextual DM and exact message link, never private content or aggregate message counts as text', async () => {
    const d = deps()
    const body = notification()
    Object.assign(body.notification, {
      content: { body: 'secret message' },
      sender: '@kirra:localhost',
    })
    await handleNotify(d, body)
    expect(d.sent).toEqual([
      {
        roomId: '!r:localhost',
        eventId: '$e',
        kind: 'dm',
        title: 'Kirra Walsh',
        href: '/dm/!r%3Alocalhost?event=%24e',
        unread: 7,
      },
    ])
    expect(JSON.stringify(d.sent)).not.toContain('secret')
    expect(d.complete).toHaveBeenCalledWith('k1', '$e')
  })
  it.each(['comment', 'like'] as const)('does not push %s by default', async (kind) => {
    const d = deps()
    await handleNotify(d, notification(kind))
    expect(d.sent).toEqual([])
    expect(d.claim).not.toHaveBeenCalled()
  })
  it('honours opt-in and links comments to their post and comment event', async () => {
    const d = deps({
      preferences: vi.fn(async () => ({ dms: false, comments: true, likes: true })),
    })
    await handleNotify(d, notification('comment'))
    await handleNotify(d, notification('like'))
    await handleNotify(d, notification('dm'))
    expect(d.sent).toHaveLength(2)
    expect(d.sent[0]).toMatchObject({ kind: 'comment', href: '/u/alice?post=%24post&event=%24e' })
  })
  it('sends a message reaction independently of DMs and opens the conversation', async () => {
    const body = notification()
    body.notification.type = 'm.room.encrypted'
    body.notification.sender_display_name = 'Alex'
    body.notification.relation = { relType: 'au.heard.feedback', inReplyTo: false }
    body.notification.devices[0]!.tweaks!['au.heard.context'] = {
      kind: 'message_reaction',
      title: 'Someone',
      href: '/dm/!r%3Alocalhost',
    }
    const off = deps()
    await handleNotify(off, body)
    expect(off.claim).not.toHaveBeenCalled()
    const on = deps({ preferences: async () => ({ dms: false, comments: false, likes: true }) })
    await handleNotify(on, body)
    expect(on.sent).toEqual([
      {
        kind: 'message_reaction',
        title: 'Alex',
        reactionTarget: 'message',
        href: '/dm/!r%3Alocalhost',
        eventId: '$e',
        roomId: '!r:localhost',
        unread: 7,
      },
    ])
    delete body.notification.relation
    await handleNotify(on, body)
    expect(on.sent).toHaveLength(1)
  })
  it('rejects receipts and feedback under stale DM rules but allows true replies', async () => {
    const d = deps()
    const body = notification()
    body.notification.type = 'm.room.encrypted'
    body.notification.relation = { relType: 'au.heard.feedback', inReplyTo: false }
    await handleNotify(d, body)
    expect(d.claim).not.toHaveBeenCalled()
    body.notification.relation = { inReplyTo: true }
    await handleNotify(d, body)
    expect(d.sent).toHaveLength(1)
  })
  it('identifies reactions to posts and opens the original post', async () => {
    const d = deps({ preferences: async () => ({ dms: false, comments: false, likes: true }) })
    const body = notification('like')
    body.notification.sender_display_name = 'Alex'
    await handleNotify(d, body)
    expect(d.sent[0]).toMatchObject({
      kind: 'like',
      reactionTarget: 'post',
      title: 'Alex',
      href: '/u/alice?post=%24post',
    })
  })
  it('opens the original comment when a heart targets that comment', async () => {
    const d = deps({
      preferences: vi.fn(async () => ({ dms: true, comments: false, likes: true })),
    })
    const body = notification('like')
    body.notification.devices[0]!.tweaks!['au.heard.context'] = {
      kind: 'like',
      title: 'New like',
      href: '/u/alice?post=%24post',
      focusEventId: '$comment',
    }
    await handleNotify(d, body)
    expect(d.sent[0]).toMatchObject({
      eventId: '$e',
      title: 'Someone',
      reactionTarget: 'comment',
      href: '/u/alice?post=%24post&event=%24comment',
    })
  })
  it('drops silent encrypted sync updates even when the DM rule requested a push', async () => {
    const d = deps()
    const body = notification()
    body.notification.silent = true
    await handleNotify(d, body)
    expect(d.find).not.toHaveBeenCalled()
    expect(d.send).not.toHaveBeenCalled()
  })
  it('drops count-only updates and unclassified state, post and connection events', async () => {
    const d = deps()
    const body = notification()
    delete body.notification.event_id
    await handleNotify(d, body)
    const unclassified = notification()
    delete unclassified.notification.devices[0]!.tweaks
    await handleNotify(d, unclassified)
    expect(d.sent).toEqual([])
  })
  it('rejects unknown pushkeys and expired subscriptions but leaves other apps alone', async () => {
    const d = deps({ send: vi.fn(async () => 'gone' as const) })
    const body = notification()
    body.notification.devices.push(
      { app_id: 'au.heard.web', pushkey: 'missing' },
      { app_id: 'au.heard.agent', pushkey: 'agent' },
    )
    expect((await handleNotify(d, body)).rejected).toEqual(['k1', 'missing'])
    expect(d.remove).toHaveBeenCalledWith('k1')
  })
  it('suppresses completed retries and releases failed sends so the homeserver can retry', async () => {
    const d = deps({ claim: vi.fn(async () => 'delivered' as const) })
    await handleNotify(d, notification())
    expect(d.sent).toEqual([])
    const failed = deps({ send: vi.fn(async () => 'error' as const) })
    await expect(handleNotify(failed, notification())).rejects.toThrow('retry later')
    expect(failed.release).toHaveBeenCalledWith('k1', '$e')
    expect(failed.complete).not.toHaveBeenCalled()
  })
  it('keeps the delivery lease if recording fails after a successful send', async () => {
    const d = deps({
      complete: vi.fn(async () => {
        throw new Error('database unavailable')
      }),
    })
    await expect(handleNotify(d, notification())).rejects.toThrow('database unavailable')
    expect(d.send).toHaveBeenCalledOnce()
    expect(d.release).not.toHaveBeenCalled()
  })
  it('does not acknowledge a delivery leased by another invocation', async () => {
    const d = deps({ claim: vi.fn(async () => 'busy' as const) })
    await expect(handleNotify(d, notification())).rejects.toThrow('in progress')
    expect(d.send).not.toHaveBeenCalled()
  })
  it.each([
    'https://evil.test/dm/room',
    '//evil.test/u/alice',
    '/dm/another-room',
    '/settings',
    '/u/alice?post=x&redirect=https://evil.test',
  ])('rejects unsafe or incorrect destinations: %s', async (href) => {
    const d = deps()
    const body = notification()
    body.notification.devices[0]!.tweaks!['au.heard.context'] = { kind: 'dm', title: 'Test', href }
    await handleNotify(d, body)
    expect(d.sent).toEqual([])
  })
})
