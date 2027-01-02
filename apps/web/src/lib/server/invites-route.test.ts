import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const fixture = vi.hoisted(() => ({
  origin: 'https://heardme.app',
  who: vi.fn(),
  insert: vi.fn(),
  rows: vi.fn(),
  select: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  gt: vi.fn(),
  not: vi.fn(),
  provider: vi.fn(),
  fetch: vi.fn(),
  rate: vi.fn(),
  operator: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIs: fixture.who }))
vi.mock('./operator-access', () => ({ authorizeOperator: fixture.operator }))
vi.mock('./security-store', () => ({ securityStore: () => ({ rate: fixture.rate }) }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => ({
      select: fixture.select.mockReturnThis(),
      update: fixture.update.mockReturnThis(),
      eq: fixture.eq.mockReturnThis(),
      gt: fixture.gt.mockReturnThis(),
      not: fixture.not.mockReturnThis(),
      order: fixture.rows,
      insert: fixture.insert,
    }),
  }),
}))
vi.mock('./operator-deps', () => ({ operatorDeps: () => ({ provider: fixture.provider }) }))
vi.mock('./secrets', () => ({
  decryptSecret: (value: string) =>
    value === 'sms-key'
      ? JSON.stringify({ apiKey: 'fixture', apiSecret: 'fixture' })
      : 'fixture-key',
}))
vi.mock('./env', () => ({
  serverEnv: () => ({
    APP_ENCRYPTION_KEY: 'fixture-signing-key',
    ACCOUNT_SECURITY_APP_URL: fixture.origin,
  }),
}))
import { GET, POST } from '@/app/api/invites/route'
import { POST as operatorPost } from '@/app/api/operator/email-invite/route'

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
    expect(fixture.update).toHaveBeenCalledWith({
      sent_at: expect.any(String),
      sent_label: 'Email fr•••@e•••',
    })
    expect(fixture.eq).toHaveBeenCalledWith('code', fixture.insert.mock.calls[0]![0].code)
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

describe('direct SMS invitations', () => {
  const sms = { phone: '+61491570006', requestId: '11111111-1111-4111-8111-111111111111' }
  beforeEach(() => {
    fixture.rate.mockResolvedValue(true)
    fixture.provider.mockResolvedValue({
      provider: 'kudosity',
      sender: 'Heard',
      enabled: true,
      encrypted_key: 'sms-key',
    })
    fixture.fetch.mockImplementation(async () =>
      Response.json({ error: { code: 'SUCCESS' }, message_id: 123 }),
    )
  })

  it('delivers a seven-day, single-use signup URL through the configured SMS service', async () => {
    fixture.origin = 'https://community.example'
    const response = await POST(request(sms))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ sent: true })
    expect(fixture.provider).toHaveBeenCalledWith('sms')
    const [url, options] = fixture.fetch.mock.calls[0]!
    expect(url).toBe('https://api.transmitsms.com/send-sms.json')
    const form = new URLSearchParams(options.body)
    expect(form.get('to')).toBe('61491570006')
    expect(form.get('from')).toBe('Heard')
    const row = fixture.insert.mock.calls[0]![0]
    expect(fixture.update).toHaveBeenCalledWith({
      sent_at: expect.any(String),
      sent_label: 'SMS ••• 0006',
    })
    expect(row.uses_left).toBe(1)
    expect(row.code).toMatch(/^[0-9a-f]{64}$/)
    expect(Date.parse(row.expires_at) - Date.now()).toBeCloseTo(7 * 86400000, -4)
    expect(form.get('message')).toContain('https://community.example/signup?invite=' + row.code)
    expect(form.get('message')!.length).toBeLessThanOrEqual(160)
    expect(JSON.stringify([row, fixture.rate.mock.calls])).not.toContain(sms.phone.slice(1))
  })

  it('also authorises admin invitations through the operator endpoint', async () => {
    fixture.operator.mockResolvedValue('owner:fixture')
    const response = await operatorPost(request(sms))
    expect(response.status).toBe(200)
    expect(fixture.operator).toHaveBeenCalledOnce()
    expect(fixture.insert.mock.calls[0]![0].created_by).toBe('owner:fixture')
  })

  it('rejects unsigned, mixed, malformed, landline and noncanonical requests', async () => {
    fixture.who.mockResolvedValueOnce(null)
    expect((await POST(request(sms))).status).toBe(401)
    for (const body of [
      { ...sms, email: 'friend@example.test' },
      { ...sms, phone: '0491570006' },
      { ...sms, phone: '+61255500000' },
      { ...sms, phone: '+610491570006' },
      { ...sms, phone: '+0001234' },
      { ...sms, requestId: 'no' },
      { ...sms, message: 'hello' },
    ])
      expect((await POST(request(body))).status).toBe(400)
    expect(fixture.rate).not.toHaveBeenCalled()
    expect(fixture.insert).not.toHaveBeenCalled()
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('fails before creating an invite if SMS is disabled or the origin is unsafe', async () => {
    fixture.provider.mockResolvedValueOnce(null).mockResolvedValueOnce({ enabled: false })
    for (const origin of [
      'https://community.example',
      'https://community.example',
      'http://unsafe.example',
      'https://user@unsafe.example',
    ]) {
      fixture.origin = origin
      const response = await POST(request(sms))
      expect(response.status).toBe(503)
      expect(await response.json()).toEqual({ error: 'sms_unavailable' })
    }
    expect(fixture.insert).not.toHaveBeenCalled()
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('throttles repeat texts and counts retries without creating a second link', async () => {
    fixture.fetch.mockResolvedValueOnce(Response.json({ error: { code: 'SUCCESS' } }))
    const unknown = await POST(request(sms))
    expect(unknown.status).toBe(503)
    expect(await unknown.json()).toEqual({ error: 'sms_unknown' })
    const row = fixture.insert.mock.calls[0]![0]
    fixture.rows.mockResolvedValue({ data: [{ ...row, created_at: new Date().toISOString() }] })
    fixture.rate.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    expect((await POST(request(sms))).status).toBe(429)
    fixture.rate.mockResolvedValueOnce(false)
    expect((await POST(request(sms))).status).toBe(429)
    expect(fixture.fetch).toHaveBeenCalledOnce()
    expect((await POST(request(sms))).status).toBe(200)
    expect(fixture.insert).toHaveBeenCalledOnce()
    expect(fixture.fetch.mock.calls[1]![1].body).toEqual(fixture.fetch.mock.calls[0]![1].body)
  })

  it('shares the direct invitation limit with email and stops when the destination hits its cap', async () => {
    fixture.rows.mockResolvedValueOnce({
      data: Array.from({ length: 20 }, (_, i) => ({
        code: 'previous-' + i,
        created_at: new Date().toISOString(),
        uses_left: 0,
      })),
    })
    expect((await POST(request(sms))).status).toBe(429)
    expect(fixture.rate).not.toHaveBeenCalled()
    fixture.rate
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
    expect((await POST(request(sms))).status).toBe(429)
    expect(fixture.rate.mock.calls.map(([, limit, seconds]) => [limit, seconds])).toEqual([
      [20, 86400],
      [1, 60],
      [3, 86400],
    ])
    expect(fixture.insert).not.toHaveBeenCalled()
    expect(fixture.fetch).not.toHaveBeenCalled()
  })

  it('never reports a rejected SMS as sent or returns provider details', async () => {
    fixture.fetch.mockResolvedValueOnce(
      Response.json({ error: { code: 'NO_ACCESS', description: sms.phone } }),
    )
    const response = await POST(request(sms))
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: 'sms_failed' })
    expect(fixture.update).not.toHaveBeenCalled()
  })
})

describe('pending invitations', () => {
  const pending = () => GET(new NextRequest('https://heard.example/api/invites?pending=1'))
  it('requires authentication', async () => {
    fixture.who.mockResolvedValue(null)
    expect((await pending()).status).toBe(401)
    expect(fixture.select).not.toHaveBeenCalled()
  })
  it('reads only this sender’s live, confirmed invitations without returning codes', async () => {
    const row = {
      sent_label: 'SMS ••• 0006',
      sent_at: '2027-01-02T00:00:00Z',
      expires_at: '2027-01-09T00:00:00Z',
    }
    fixture.rows.mockResolvedValue({ data: [row], error: null })
    const response = await pending()
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(await response.json()).toEqual({ pending: [row] })
    expect(fixture.select).toHaveBeenCalledWith('sent_at, sent_label, expires_at')
    expect(fixture.eq).toHaveBeenCalledWith('created_by', '@brad:heard.example')
    expect(fixture.gt).toHaveBeenCalledWith('uses_left', 0)
    expect(fixture.gt).toHaveBeenCalledWith('expires_at', expect.any(String))
    expect(fixture.not).toHaveBeenCalledWith('sent_at', 'is', null)
    expect(fixture.rows).toHaveBeenCalledWith('sent_at', { ascending: false })
  })
})
