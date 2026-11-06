import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'

const core = vi.hoisted(() => ({ enablePush: vi.fn(), syncPushRules: vi.fn() }))
vi.mock('@heard/core', () => ({ ...core, disablePush: vi.fn(), watchRooms: vi.fn() }))
import { restoreNotifications } from './push'

describe('restoring an enabled device subscription', () => {
  let heard: HeardClient
  let saved: Map<string, string>
  const getSubscription = vi.fn()
  const register = vi.fn()
  const fetcher = vi.fn()
  beforeEach(() => {
    vi.clearAllMocks()
    heard = { matrix: { getAccessToken: () => 'test-token' } } as unknown as HeardClient
    saved = new Map([['heard.pushkey', 'old-key']])
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
    })
    vi.stubGlobal('window', { PushManager: {} })
    vi.stubGlobal('Notification', { permission: 'granted' })
    vi.stubGlobal('navigator', {
      serviceWorker: { register, ready: Promise.resolve({ pushManager: { getSubscription } }) },
    })
    vi.stubGlobal('fetch', fetcher)
    register.mockResolvedValue({ pushManager: { getSubscription } })
    getSubscription.mockResolvedValue({
      toJSON: () => ({
        endpoint: 'https://push.example/device',
        keys: { p256dh: 'key', auth: 'auth' },
      }),
    })
    fetcher.mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ pushkey: 'restored-key', gatewayUrl: 'https://heard.test/push' }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it('restores server registration using the existing subscription without requesting permission', async () => {
    expect(await restoreNotifications(heard)).toBe('on')
    expect(register).toHaveBeenCalledWith('/sw.js')
    expect(fetcher).toHaveBeenCalledWith(
      '/api/push/subscribe',
      expect.objectContaining({ method: 'POST' }),
    )
    expect(core.enablePush).toHaveBeenCalledWith(heard.matrix, {
      pushkey: 'restored-key',
      gatewayUrl: 'https://heard.test/push',
      deviceName: 'heard web',
    })
    expect(saved.get('heard.pushkey')).toBe('restored-key')
    await restoreNotifications(heard)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it('does not display On when the browser has lost its subscription', async () => {
    getSubscription.mockResolvedValue(null)
    expect(await restoreNotifications(heard)).toBe('off')
    expect(saved.has('heard.pushkey')).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('does not enable a device the user turned off', async () => {
    saved.clear()
    saved.set('heard.push-opt-in', 'off')
    expect(await restoreNotifications(heard)).toBe('off')
    expect(register).not.toHaveBeenCalled()
  })

  it('does not claim success on server failure and retries', async () => {
    fetcher.mockResolvedValueOnce(new Response('', { status: 503 }))
    await expect(restoreNotifications(heard)).rejects.toThrow()
    expect(saved.get('heard.pushkey')).toBe('old-key')
    expect(core.enablePush).not.toHaveBeenCalled()
    expect(await restoreNotifications(heard)).toBe('on')
  })
  it('recovers an existing permitted subscription when the local push key is missing', async () => {
    saved.clear()
    expect(await restoreNotifications(heard)).toBe('on')
    expect(saved.get('heard.pushkey')).toBe('restored-key')
    expect(core.enablePush).toHaveBeenCalledTimes(1)
  })
  it('does not create a new subscription or prompt when no subscription exists', async () => {
    saved.clear()
    getSubscription.mockResolvedValue(null)
    expect(await restoreNotifications(heard)).toBe('off')
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('allows a user-requested recheck to bypass the recent successful check', async () => {
    await restoreNotifications(heard)
    await restoreNotifications(heard, { force: true })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
