import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLegacyAppLaunch, lastLocation, rememberLocation, resumablePath } from './last-location'

const account = { userId: '@alex:heard.test', homeserverUrl: 'https://matrix.heard.test' }
const chat = '/messages/!steve%3Aheard.test'

beforeEach(() => {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('last screen', () => {
  it('remembers navigation per account and homeserver', () => {
    expect(lastLocation(account)).toBe('/home')
    rememberLocation(account, chat)
    expect(lastLocation(account)).toBe(chat)
    expect(lastLocation({ ...account, userId: '@someone:heard.test' })).toBe('/home')
    expect(lastLocation({ ...account, homeserverUrl: 'https://other.test' })).toBe('/home')
    rememberLocation(account, '/settings/agents')
    expect(lastLocation(account)).toBe('/settings/agents')
  })

  it.each([
    '/',
    '/login',
    '/signup',
    '/welcome',
    '/recovery/setup',
    '/device/approve',
    '/settings/profile/liven/connect',
    '/g/join/invitation',
    '/herds/new',
    '/messages?token=secret',
    '/home#secret',
    '//evil.test',
    'https://evil.test',
    'javascript:alert(1)',
    '/home\\evil',
  ])('does not remember transient or unsafe destination %s', (path) => {
    rememberLocation(account, chat)
    rememberLocation(account, path)
    expect(resumablePath(path)).toBe(false)
    expect(lastLocation(account)).toBe(chat)
    vi.stubGlobal('localStorage', { getItem: () => path })
    expect(lastLocation(account)).toBe('/home')
  })

  it('falls back safely when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    })
    expect(() => rememberLocation(account, chat)).not.toThrow()
    expect(lastLocation(account)).toBe('/home')
  })
})

describe('older installed app launches', () => {
  const launch = {
    path: '/home',
    search: '',
    hash: '',
    standalone: true,
    navigationType: 'navigate',
    referrer: '',
  }
  it('recognises a cold launch using the previous manifest', () => {
    expect(isLegacyAppLaunch(launch)).toBe(true)
  })
  it.each([
    { path: chat },
    { search: '?find=people' },
    { hash: '#post' },
    { standalone: false },
    { navigationType: 'reload' },
    { navigationType: 'back_forward' },
    { referrer: 'https://heard.test/messages' },
  ])('preserves explicit navigation: %j', (change) => {
    expect(isLegacyAppLaunch({ ...launch, ...change })).toBe(false)
  })
})
