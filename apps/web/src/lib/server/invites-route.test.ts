import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const fixture = vi.hoisted(() => ({
  origin: 'https://heardme.app',
  who: vi.fn(),
  insert: vi.fn(),
  rows: vi.fn(),
  provider: vi.fn(),
  fetch: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIs: fixture.who }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ order: fixture.rows }) }),
      insert: fixture.insert,
    }),
  }),
}))
vi.mock('./operator-deps', () => ({ operatorDeps: () => ({ provider: fixture.provider }) }))
vi.mock('./secrets', () => ({ decryptSecret: () => 'fixture-key' }))
vi.mock('./env', () => ({
  serverEnv: () => ({
    APP_ENCRYPTION_KEY: 'fixture-signing-key',
    ACCOUNT_SECURITY_APP_URL: fixture.origin,
  }),
}))
import { POST } from '@/app/api/invites/route'

function request(
  body: unknown = {
    email: 'friend@example.com',
    requestId: '11111111-1111-4111-8111-111111111111',
  },
) {
  return new NextRequest('https://untrusted.example/api/invites', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
beforeEach(() => {
  fixture.origin = 'https://heardme.app'
  vi.resetAllMocks()
  fixture.who.mockResolvedValue('@brad:heard.example')
  fixture.insert.mockResolvedValue({ error: null })
  fixture.rows.mockResolvedValue({ data: [], error: null })
  fixture.provider.mockResolvedValue({
    provider: 'resend',
    enabled: true,
    sender: 'hello@heardme.app',
    encrypted_key: 'fixture',
  })
  fixture.fetch.mockResolvedValue(
    new Response('{"id":"email-1"}', { headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fixture.fetch)
})
afterEach(() => vi.unstubAllGlobals())

describe('email invitation route', () => {
  it('requires a signed-in member before touching storage or email', async () => {
    fixture.who.mockResolvedValue(null)
    expect((await POST(request())).status).toBe(401)
    expect(fixture.rows).not.toHaveBeenCalled()
    expect(fixture.fetch).not.toHaveBeenCalled()
  })
  it('sends using configured origin and a stable idempotency key without returning the join token', async () => {
    const response = await POST(request())
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true })
    const [url, options] = fixture.fetch.mock.calls[0]!
    expect(url).toBe('https://api.resend.com/emails')
    const payload = JSON.parse(options.body)
    expect(payload.to).toEqual(['friend@example.com'])
    expect(payload.from).toBe('Heard <hello@heardme.app>')
    expect(payload.reply_to).toBe('support@heardme.app')
    expect(payload.html).toContain('https://heardme.app/icon-192.png')
    expect(payload.html).toContain('Join Heard')
    expect(payload.text).toContain('https://heardme.app/signup?invite=')
    expect(payload.text).not.toContain('untrusted.example')
    const token = fixture.insert.mock.calls[0]![0].code
    expect(token).toMatch(/^[a-f0-9]{64}$/)
    expect(options.headers['Idempotency-Key']).toBe(`heard-invite-${token}`)
  })
  it('uses the self-hosted domain and routes invitations via the enabled email service', async () => {
    fixture.origin = 'https://community.example'
    fixture.provider.mockResolvedValue({
      provider: 'resend',
      enabled: true,
      sender: 'team@community.example',
      encrypted_key: 'fixture',
    })
    expect((await POST(request())).status).toBe(200)
    expect(fixture.provider).toHaveBeenCalledWith('email')
    const payload = JSON.parse(fixture.fetch.mock.calls[0]![1].body)
    expect(payload.html).toContain('https://community.example/signup?invite=')
    expect(payload.reply_to).toBe('team@community.example')
    expect(payload.html).not.toContain('heardme.app')
  })
  it('rejects malformed inputs without sending', async () => {
    expect((await POST(request({ email: 'bad' }))).status).toBe(400)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })
  it('does not report success for empty, non-JSON, malformed or rejected provider responses', async () => {
    for (const response of [
      new Response(''),
      new Response('oops', { headers: { 'Content-Type': 'application/json' } }),
      new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
      new Response('{"error":"unavailable"}', { status: 503 }),
    ]) {
      fixture.fetch.mockResolvedValueOnce(response)
      const result = await POST(request())
      expect(result.status).toBe(503)
      expect(await result.json()).toEqual({ error: 'email_unavailable' })
    }
  })
  it('rejects senders outside the Heard domain', async () => {
    fixture.provider.mockResolvedValue({ enabled: true, sender: 'hello@other.example' })
    expect((await POST(request())).status).toBe(503)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })
  it('does not try delivery when the provider is disabled', async () => {
    fixture.provider.mockResolvedValue({ enabled: false })
    expect((await POST(request())).status).toBe(503)
    expect(fixture.fetch).not.toHaveBeenCalled()
  })
})
