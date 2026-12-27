import { afterEach, expect, it, vi } from 'vitest'

vi.mock('./env', () => ({ serverEnv: () => ({ ACCOUNT_SECURITY_APP_URL: 'https://heardme.app' }) }))
vi.mock('./secrets', () => ({
  encryptSecret: vi.fn(),
  decryptSecret: (cipher: string) =>
    cipher === 'sms'
      ? JSON.stringify({ identifier: 'AC' + '1'.repeat(32), apiKey: 'a'.repeat(32) })
      : 'provider-key',
}))
vi.mock('./operator-deps', () => ({
  operatorDeps: () => ({
    provider: async (channel: string) => ({
      provider: channel === 'sms' ? 'twilio' : 'resend',
      enabled: true,
      sender: 'hello@heardme.app',
      encrypted_key: channel,
    }),
  }),
}))
vi.mock('./security-store', () => ({ securityStore: () => ({}) }))
vi.mock('./supabase-admin', () => ({ createAdminClient: vi.fn() }))
vi.mock('./matrix-fetch', () => ({ matrixServerFetch: vi.fn() }))
import { securityDeps } from './security-deps'

afterEach(() => vi.unstubAllGlobals())

it('sends a recovery link tied to its code without including the code in the URL', async () => {
  const fetch = vi.fn(async () => Response.json({ id: 'accepted' }))
  vi.stubGlobal('fetch', fetch)
  const challengeId = '00000000-0000-4000-8000-000000000124'
  await securityDeps().send('email', 'alice@example.com', '12345678', challengeId)
  const body = JSON.parse(
    (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
  )
  expect(body.to).toEqual(['alice@example.com'])
  expect(body.text).toContain('12345678')
  const link = body.text.match(/https:\/\/\S+/)[0]
  expect(link).toBe(`https://heardme.app/reset-password?challenge=${challengeId}`)
  expect(link).not.toContain('12345678')
})

it('does not put password reset links in other security emails', async () => {
  const fetch = vi.fn(async () => Response.json({ id: 'accepted' }))
  vi.stubGlobal('fetch', fetch)
  await securityDeps().send('email', 'alice@example.com', '12345678')
  const body = JSON.parse(
    (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
  )
  expect(body.text).not.toContain('/reset-password')
})

it('uses the active SMS service for security codes and never creates a Kudosity receipt for Twilio', async () => {
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ sid: 'SM123', status: 'queued' }))
  vi.stubGlobal('fetch', send)
  expect(await securityDeps().send('sms', '+12025550123', '12345678')).toBeUndefined()
  const [url, options] = send.mock.calls[0]!
  expect(url).toContain('https://api.twilio.com/')
  expect(new URLSearchParams(options?.body as string).get('Body')).toContain('12345678')
})
