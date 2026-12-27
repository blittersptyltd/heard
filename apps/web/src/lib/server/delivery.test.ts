import { describe, expect, it, vi } from 'vitest'
import { deliver, providerCredentials } from './delivery'
import { postRelay, relayUrl } from './delivery-relay'
import { operatorAction, type OperatorDeps } from './operator'

vi.mock('./delivery-relay', async (original) => ({
  ...(await original<typeof import('./delivery-relay')>()),
  postRelay: vi.fn(),
}))
const apiKey = 'sample-for-local-testing'
const email = {
  to: 'recipient@example.org',
  text: 'Sample',
  html: '<p>Sample</p>',
  subject: 'Test',
  replyTo: 'reply@example.org',
}
const sms = { to: '+12025550123', text: 'Sample' }
const sender = 'team@example.org'
describe('delivery adapters', () => {
  it('uses SendGrid API region, text and HTML and expects 202', async () => {
    const key = providerCredentials({ provider: 'sendgrid', apiKey, region: 'eu' })!
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(Response.json({}))
    expect((await deliver('sendgrid', sender, key, email, send)).status).toBe('accepted')
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe('https://api.eu.sendgrid.com/v3/mail/send')
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer ' + apiKey })
    expect(JSON.parse(init?.body as string)).toMatchObject({
      personalizations: [{ to: [{ email: email.to }] }],
      content: [
        { type: 'text/plain', value: email.text },
        { type: 'text/html', value: email.html },
      ],
    })
    expect((await deliver('sendgrid', sender, key, email, send)).status).toBe('unknown')
  })
  it('sends multipart Mailgun emails to the sending domain', async () => {
    const key = providerCredentials({
      provider: 'mailgun',
      apiKey,
      region: 'us',
      identifier: 'mg.example.org',
    })!
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'accepted' }))
    expect((await deliver('mailgun', sender, key, email, send)).status).toBe('accepted')
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe('https://api.mailgun.net/v3/mg.example.org/messages')
    expect(init?.headers).toMatchObject({
      Authorization: 'Basic ' + Buffer.from('api:' + apiKey).toString('base64'),
    })
    expect(Object.fromEntries((init?.body as FormData).entries())).toMatchObject({
      from: sender,
      to: email.to,
      'h:Reply-To': email.replyTo,
      html: email.html,
    })
  })
  it('uses regional Sinch batches and rejects a missing receipt', async () => {
    const key = providerCredentials({
      provider: 'sinch',
      apiKey,
      region: 'au',
      identifier: 'plan-id',
    })!
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 'batch' }))
      .mockResolvedValueOnce(Response.json({}))
    expect((await deliver('sinch', 'Heard', key, sms, send)).status).toBe('accepted')
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe('https://au.sms.api.sinch.com/xms/v1/plan-id/batches')
    expect(JSON.parse(init?.body as string)).toEqual({
      from: 'Heard',
      to: ['12025550123'],
      body: sms.text,
    })
    expect((await deliver('sinch', 'Heard', key, sms, send)).status).toBe('unknown')
  })
  it('uses Twilio form data and suppresses private errors without retry', async () => {
    const identifier = 'AC' + '1'.repeat(32)
    const key = providerCredentials({ provider: 'twilio', apiKey, identifier })!
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ sid: 'SM1', status: 'failed', error_message: sms.to }))
    const result = await deliver('twilio', 'Heard', key, sms, send)
    expect(result.status).toBe('failed')
    expect(JSON.stringify(result)).not.toContain(sms.to)
    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0]!
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/' + identifier + '/Messages.json')
    expect(Object.fromEntries(new URLSearchParams(init?.body as string))).toEqual({
      From: 'Heard',
      To: sms.to,
      Body: sms.text,
    })
  })
  it.each(['email-relay', 'sms-relay'] as const)(
    'passes only intended fields to %s',
    async (provider) => {
      const identifier = 'https://relay.example.org/delivery'
      const key = providerCredentials({ provider, apiKey, identifier })!
      vi.mocked(postRelay).mockResolvedValueOnce(Response.json({ id: 'message' }))
      const message = provider === 'sms-relay' ? sms : email
      expect((await deliver(provider, sender, key, { ...message, id: 'stable' })).status).toBe(
        'accepted',
      )
      expect(postRelay).toHaveBeenCalledWith(
        identifier,
        apiKey,
        expect.objectContaining({
          channel: provider.split('-')[0],
          to: message.to,
          text: message.text,
          from: sender,
        }),
        'stable',
      )
    },
  )
  it.each([
    'http://example.org',
    'https://localhost',
    'https://127.0.0.1',
    'https://example.org?token=oops',
    'https://user@example.org',
  ])('rejects unsuitable relay URL %s', (url) => {
    expect(() => relayUrl(url)).toThrow()
  })
  it('keeps provider credentials encrypted together, rejects partial replacement', async () => {
    const mutate = vi.fn(),
      encrypt = vi.fn(() => 'cipher')
    const deps = { mutate, encrypt, provider: vi.fn() } as unknown as OperatorDeps
    const data = {
      action: 'provider.save',
      provider: 'sms-relay',
      sender: 'Heard',
      enabled: true,
      identifier: 'https://relay.example.org/send',
    }
    await expect(operatorAction(deps, 'admin', data)).rejects.toMatchObject({ status: 400 })
    expect(mutate).not.toHaveBeenCalled()
    await operatorAction(deps, 'admin', { ...data, apiKey })
    expect(JSON.parse(encrypt.mock.calls[0]!.join(''))).toMatchObject({
      identifier: data.identifier,
      apiKey,
    })
    expect(mutate).toHaveBeenCalledWith('admin', 'provider.save', {
      sender: 'Heard',
      provider: 'sms-relay',
      enabled: true,
      encrypted_key: 'cipher',
    })
  })
})
