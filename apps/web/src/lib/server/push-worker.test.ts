import { notificationWorker } from '../notification-worker'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function worker() {
  const handlers: Record<string, (event: unknown) => void> = {}
  const showNotification = vi.fn(async () => undefined)
  const navigate = vi.fn(async () => undefined)
  const focus = vi.fn(async () => undefined)
  runInNewContext(notificationWorker, {
    URL,
    Response,
    self: {
      location: { origin: 'https://heardme.app' },
      addEventListener: (name: string, fn: (event: unknown) => void) => {
        handlers[name] = fn
      },
      registration: { showNotification },
      clients: { matchAll: async () => [{ navigate, focus }] },
    },
  })
  return { handlers, showNotification, navigate, focus }
}
describe('push notification display and navigation', () => {
  it.each(['message', 'post', 'comment'])(
    'names the actor and the %s that received a reaction',
    async (reactionTarget) => {
      const w = worker()
      let pending: unknown
      w.handlers.push!({
        waitUntil: (task: unknown) => {
          pending = task
        },
        data: {
          json: () => ({
            kind: reactionTarget === 'message' ? 'message_reaction' : 'like',
            reactionTarget,
            title: 'Alex',
            roomId: '!r',
            eventId: '$r',
            href: reactionTarget === 'message' ? '/dm/!r' : '/u/alice?post=%24p',
          }),
        },
      })
      await pending
      expect(w.showNotification).toHaveBeenCalledWith(
        'New reaction',
        expect.objectContaining({
          body: `Alex reacted to your ${reactionTarget}.`,
        }),
      )
    },
  )
  it('keeps queued legacy likes visible without treating the old title as a name', async () => {
    const w = worker()
    w.handlers.push!({
      waitUntil: () => {},
      data: {
        json: () => ({
          kind: 'like',
          title: 'Alex liked your post or comment',
          roomId: '!r',
          eventId: '$old',
        }),
      },
    })
    expect(w.showNotification).toHaveBeenCalledWith(
      'New reaction',
      expect.objectContaining({
        body: 'Someone reacted to your post or comment.',
      }),
    )
  })
  it('shows a comment alert and preserves post and event on tap', async () => {
    const w = worker()
    let pending: unknown
    const waitUntil = (task: unknown) => {
      pending = task
    }
    w.handlers.push!({
      waitUntil,
      data: {
        json: () => ({
          kind: 'comment',
          title: 'New comment',
          roomId: '!r',
          eventId: '$c',
          href: '/u/alice?post=%24p&event=%24c',
        }),
      },
    })
    await pending
    expect(w.showNotification).toHaveBeenCalledWith(
      'New comment',
      expect.objectContaining({ body: 'Someone commented on your post', renotify: false }),
    )
    const args = w.showNotification.mock.calls[0] as unknown as [string, { data: unknown }]
    w.handlers.notificationclick!({
      waitUntil,
      notification: { close: vi.fn(), data: args[1].data },
    })
    await pending
    expect(w.navigate).toHaveBeenCalledWith('/u/alice?post=%24p&event=%24c')
    expect(w.focus).toHaveBeenCalled()
  })
  it('reuses the same quiet tag on delivery retries while still satisfying visible push requirements', async () => {
    const w = worker()
    const data = {
      kind: 'dm',
      roomId: '!r',
      eventId: '$message',
      title: 'Kirra',
      href: '/dm/!r?event=%24message',
    }
    for (let i = 0; i < 2; i++) {
      let pending: unknown
      w.handlers.push!({
        data: { json: () => data },
        waitUntil: (task: unknown) => {
          pending = task
        },
      })
      await pending
    }
    expect(w.showNotification).toHaveBeenCalledTimes(2)
    expect(w.showNotification.mock.calls[0]).toEqual(w.showNotification.mock.calls[1])
    expect(w.showNotification).toHaveBeenLastCalledWith(
      'Kirra',
      expect.objectContaining({ body: 'New direct message', tag: '!r:$message', renotify: false }),
    )
  })
  it('ignores old generic or count-only pushes instead of mislabelling them as a DM', () => {
    const w = worker()
    w.handlers.push!({ data: { json: () => ({ unread: 52 }) } })
    expect(w.showNotification).not.toHaveBeenCalled()
  })
  it('cannot navigate to an external URL from notification data', async () => {
    const w = worker()
    let pending: unknown
    w.handlers.notificationclick!({
      waitUntil: (task: unknown) => {
        pending = task
      },
      notification: { close: vi.fn(), data: { href: 'https://evil.test' } },
    })
    await pending
    expect(w.navigate).toHaveBeenCalledWith('/notifications')
  })
})

it('shows security alerts without room metadata and opens only the request review', async () => {
  const w = worker()
  let pending: unknown
  const waitUntil = (task: unknown) => {
    pending = task
  }
  const href = '/settings/devices?approval=00000000-0000-4000-8000-000000000001'
  w.handlers.push!({
    waitUntil,
    data: {
      json: () => ({
        kind: 'device_approval',
        eventId: 'device-approval:test',
        title: 'Approve a new sign-in',
        expiresAt: Date.now() + 600_000,
        href,
      }),
    },
  })
  await pending
  expect(w.showNotification).toHaveBeenCalledWith(
    'Approve a new sign-in',
    expect.objectContaining({
      body: 'A new device is asking to sign in. Open Heard to review.',
      data: { href },
      tag: 'device-approval:test',
    }),
  )
  w.handlers.notificationclick!({ waitUntil, notification: { close: vi.fn(), data: { href } } })
  await pending
  expect(w.navigate).toHaveBeenCalledWith(href)
})
it('labels delayed expired approval pushes without suggesting approval', async () => {
  const w = worker()
  let pending: unknown
  w.handlers.push!({
    waitUntil: (task: unknown) => {
      pending = task
    },
    data: {
      json: () => ({
        kind: 'device_approval',
        eventId: 'device-approval:test',
        expiresAt: 1,
        href: '/settings/devices?approval=00000000-0000-4000-8000-000000000001',
      }),
    },
  })
  await pending
  expect(w.showNotification).toHaveBeenCalledWith(
    'heard',
    expect.objectContaining({
      body: 'This sign-in request has expired',
      data: { href: '/settings/devices' },
    }),
  )
})

it('opens current Messages routes directly from a push', async () => {
  const w = worker()
  let pending: unknown
  w.handlers.notificationclick!({
    notification: { close: vi.fn(), data: { href: '/messages/room?event=reply' } },
    waitUntil: (work: unknown) => {
      pending = work
    },
  })
  await pending
  expect(w.navigate).toHaveBeenCalledWith('/messages/room?event=reply')
})
