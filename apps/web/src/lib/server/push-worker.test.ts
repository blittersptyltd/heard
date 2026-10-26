import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

function worker() {
  const handlers: Record<string, (event: unknown) => void> = {}
  const showNotification = vi.fn(async () => undefined)
  const navigate = vi.fn(async () => undefined)
  const focus = vi.fn(async () => undefined)
  runInNewContext(readFileSync(new URL('../../../public/sw.js', import.meta.url), 'utf8'), {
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
      expect.objectContaining({ tag: '!r:$message', renotify: false }),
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
