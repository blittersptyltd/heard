import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  SUPPORT_ADDRESS,
  bareAddress,
  forwardSupportEmail,
  supportEmailFrom,
  verifyWebhook,
} from './support-email'
import { POST } from '@/app/api/email/inbound/route'

const SECRET = `whsec_${Buffer.from('test-signing-secret-32-bytes-long!').toString('base64')}`
const API_KEY = 're_test_key_not_real'
const now = () => Math.floor(Date.now() / 1000)
function sign(body: string, id = 'msg_1', timestamp = String(now()), secret = SECRET) {
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const sig = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64')
  return { id, timestamp, signature: `v1,${sig}` }
}
const event = (data: Record<string, unknown>, type = 'email.received') => ({
  type,
  created_at: '2026-11-01T00:00:00.000Z',
  data: { email_id: 'em_123', from: 'pat@example.com', to: [SUPPORT_ADDRESS], ...data },
})
function request(body: string, headers = sign(body)) {
  return new NextRequest('https://heardme.app/api/email/inbound', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'svix-id': headers.id,
      'svix-timestamp': headers.timestamp,
      'svix-signature': headers.signature,
    },
    body,
  })
}
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const RECEIVED = {
  object: 'email',
  id: 'em_123',
  from: 'Pat Lee <pat@example.com>',
  to: [SUPPORT_ADDRESS],
  subject: 'Cannot sign in',
  text: 'Hi, I cannot sign in on my phone.',
  created_at: '2026-11-01T00:00:00.000Z',
  raw: { download_url: 'https://cdn.example.com/raw/em_123?sig=x' },
}

describe('verifyWebhook', () => {
  it('accepts a valid signature, including among several', () => {
    const body = '{"a":1}'
    const h = sign(body)
    expect(verifyWebhook(body, h, SECRET)).toBe(true)
    expect(verifyWebhook(body, { ...h, signature: `v1,bm9wZQ== ${h.signature}` }, SECRET)).toBe(
      true,
    )
  })
  it('rejects a changed body, wrong secret, old timestamp or missing headers', () => {
    const body = '{"a":1}'
    const h = sign(body)
    expect(verifyWebhook('{"a":2}', h, SECRET)).toBe(false)
    expect(verifyWebhook(body, h, `whsec_${Buffer.from('other').toString('base64')}`)).toBe(false)
    const old = String(now() - 10 * 60)
    expect(verifyWebhook(body, sign(body, 'msg_1', old), SECRET)).toBe(false)
    expect(verifyWebhook(body, { ...h, signature: null }, SECRET)).toBe(false)
    expect(verifyWebhook(body, { ...h, signature: h.signature.replace('v1', 'v2') }, SECRET)).toBe(
      false,
    )
  })
})

describe('supportEmailFrom', () => {
  it('picks email.received for the support address, in to, cc or received_for', () => {
    expect(supportEmailFrom(event({}))).toEqual({ emailId: 'em_123', from: 'pat@example.com' })
    expect(
      supportEmailFrom(event({ to: ['x@heardme.app'], cc: ['Support <SUPPORT@heardme.app>'] })),
    ).not.toBeNull()
    expect(
      supportEmailFrom(event({ to: ['alias@other.com'], received_for: [SUPPORT_ADDRESS] })),
    ).not.toBeNull()
  })
  it('ignores other events, other recipients, bad ids and its own mail', () => {
    expect(supportEmailFrom(event({}, 'email.sent'))).toBeNull()
    expect(supportEmailFrom(event({ to: ['hello@heardme.app'] }))).toBeNull()
    expect(supportEmailFrom(event({ email_id: '../x' }))).toBeNull()
    expect(supportEmailFrom(event({ from: SUPPORT_ADDRESS }))).toBeNull()
    expect(supportEmailFrom(event({ from: 'Admin <admin@blitters.com>' }))).toBeNull()
    expect(supportEmailFrom(null)).toBeNull()
  })
  it('reads bare addresses', () => {
    expect(bareAddress('Pat <Pat@Example.com>')).toBe('pat@example.com')
    expect(bareAddress(' pat@example.com ')).toBe('pat@example.com')
  })
})

describe('forwardSupportEmail', () => {
  it('fetches the email and raw message, then sends once to the support inbox', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(RECEIVED))
      .mockResolvedValueOnce(new Response('From: pat@example.com\r\n\r\nraw body'))
      .mockResolvedValueOnce(json({ id: 'sent_1' }))
    const result = await forwardSupportEmail(
      { emailId: 'em_123', from: 'pat@example.com' },
      { fetch, apiKey: API_KEY },
    )
    expect(result).toEqual({ id: 'sent_1' })
    expect(fetch.mock.calls[0]![0]).toBe(
      'https://api.resend.com/emails/receiving/em_123?html_format=cid',
    )
    expect(fetch.mock.calls[0]![1].headers.Authorization).toBe(`Bearer ${API_KEY}`)
    // The signed download URL never gets the API key.
    expect(fetch.mock.calls[1]![0]).toBe(RECEIVED.raw.download_url)
    expect(fetch.mock.calls[1]![1].headers).toBeUndefined()
    const [url, init] = fetch.mock.calls[2]!
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.headers['Idempotency-Key']).toBe('support-forward/em_123')
    const sent = JSON.parse(init.body)
    expect(sent.from).toBe('heard support <support@heardme.app>')
    expect(sent.to).toEqual(['admin@blitters.com'])
    expect(sent.reply_to).toBe('pat@example.com')
    expect(sent.subject).toBe('[heard support] Cannot sign in')
    expect(sent.text).toContain('From: Pat Lee <pat@example.com>')
    expect(sent.text).toContain('I cannot sign in on my phone.')
    expect(sent.attachments).toEqual([
      {
        filename: 'original-message.eml',
        content: Buffer.from('From: pat@example.com\r\n\r\nraw body').toString('base64'),
        content_type: 'message/rfc822',
      },
    ])
  })
  it('escapes HTML and strips header line breaks from the subject', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ ...RECEIVED, raw: null, subject: 'Hi\r\nBcc: x@y.z', text: '<script>x</script>' }),
      )
      .mockResolvedValueOnce(json({ id: 'sent_2' }))
    await forwardSupportEmail(
      { emailId: 'em_123', from: 'pat@example.com' },
      { fetch, apiKey: API_KEY },
    )
    const sent = JSON.parse(fetch.mock.calls[1]![1].body)
    expect(sent.subject).toBe('[heard support] Hi Bcc: x@y.z')
    expect(sent.html).not.toContain('<script>')
    expect(sent.attachments).toBeUndefined()
  })
  it('fails at the step that failed, without the key in the error', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ message: 'nope' }, 401))
    await expect(
      forwardSupportEmail(
        { emailId: 'em_123', from: 'pat@example.com' },
        { fetch, apiKey: API_KEY },
      ),
    ).rejects.toThrow('Support forward failed at retrieve (401)')
  })
})

describe('POST /api/email/inbound', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.stubEnv('RESEND_INBOUND_WEBHOOK_SECRET', SECRET)
    vi.stubEnv('RESEND_INBOUND_API_KEY', API_KEY)
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('503s until both env vars are set, so Resend retries', async () => {
    vi.stubEnv('RESEND_INBOUND_API_KEY', '')
    const body = JSON.stringify(event({}))
    expect((await POST(request(body))).status).toBe(503)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('rejects a bad signature before doing anything', async () => {
    const body = JSON.stringify(event({}))
    const res = await POST(request(body, sign('{"other":1}')))
    expect(res.status).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('acknowledges and ignores other events and recipients', async () => {
    for (const payload of [event({}, 'email.delivered'), event({ to: ['hello@heardme.app'] })]) {
      const res = await POST(request(JSON.stringify(payload)))
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ignored: true })
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('forwards support mail and returns 200', async () => {
    fetchMock
      .mockResolvedValueOnce(json(RECEIVED))
      .mockResolvedValueOnce(new Response('raw'))
      .mockResolvedValueOnce(json({ id: 'sent_1' }))
    const res = await POST(request(JSON.stringify(event({}))))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ forwarded: true, id: 'sent_1' })
  })
  it('502s on a failed forward so Resend retries, logging no key, address or content', async () => {
    fetchMock
      .mockResolvedValueOnce(json(RECEIVED))
      .mockResolvedValueOnce(new Response('', { status: 500 }))
    const res = await POST(request(JSON.stringify(event({}))))
    expect(res.status).toBe(502)
    const logged = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls
      .flat()
      .join(' ')
    expect(logged).toBe('Support email forward failed: download 500')
    expect(logged).not.toContain(API_KEY)
    expect(logged).not.toContain('pat@example.com')
  })
})
