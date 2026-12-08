import { describe, it, expect, vi } from 'vitest'
import { isOperator, operatorAction, type OperatorDeps } from './operator'

function deps(): OperatorDeps {
  return {
    provider: vi.fn(async () => ({
      provider: 'resend' as const,
      sender: 'hello@heardme.app',
      encrypted_key: 'ciphertext',
      enabled: true,
    })),
    mutate: vi.fn(async () => {}),
    finishDelivery: vi.fn(async () => {}),
    encrypt: vi.fn(() => 'encrypted'),
    decrypt: vi.fn(() => 'private-provider-key'),
    fetch: vi.fn(async () => Response.json({ id: 'message-id' })),
  }
}
describe('operator security and delivery', () => {
  it('requires an exact explicit allowlist match', () => {
    expect(isOperator('@braddown:heardme.app', '')).toBe(false)
    expect(isOperator('@brad:other.app', '@brad:heardme.app')).toBe(false)
    expect(isOperator('@braddown:heardme.app', ' @braddown:heardme.app, ')).toBe(true)
  })
  it('encrypts replacement keys and does not expose them', async () => {
    const d = deps()
    const result = await operatorAction(d, '@admin:heardme.app', {
      action: 'provider.save',
      provider: 'resend' as const,
      sender: ' hello@heardme.app ',
      accountLabel: ' Team Heard ',
      apiKey: ' secret-key-123456789 ',
      enabled: true,
    })
    expect(d.encrypt).toHaveBeenCalledWith('secret-key-123456789')
    expect(d.mutate).toHaveBeenCalledWith('@admin:heardme.app', 'provider.save', {
      provider: 'resend' as const,
      sender: 'hello@heardme.app',
      enabled: true,
      encrypted_key: 'encrypted',
      account_label: 'Team Heard',
    })
    expect(JSON.stringify(result)).not.toContain('secret-key')
  })
  it('retains an existing key when the field is blank', async () => {
    const d = deps()
    await operatorAction(d, 'admin', {
      action: 'provider.save',
      provider: 'resend' as const,
      sender: 'hello@heardme.app',
      apiKey: '',
      enabled: true,
    })
    expect(d.encrypt).not.toHaveBeenCalled()
    expect(d.mutate).toHaveBeenCalledWith(
      'admin',
      'provider.save',
      expect.objectContaining({ encrypted_key: null }),
    )
  })
  it('requires a key on first setup and rejects malformed sender/header injection', async () => {
    const d = deps()
    d.provider = vi.fn(async () => null)
    await expect(
      operatorAction(d, 'admin', {
        action: 'provider.save',
        provider: 'resend' as const,
        sender: 'hello@heardme.app',
        enabled: true,
      }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      operatorAction(d, 'admin', {
        action: 'provider.save',
        provider: 'resend' as const,
        sender: 'hello@heardme.app',
        enabled: true,
        apiKey: 'key-with\nnewlines-12345',
      }),
    ).rejects.toMatchObject({ status: 400 })
    expect(d.mutate).not.toHaveBeenCalled()
  })
  it('does not send when rate reservation fails', async () => {
    const d = deps()
    d.mutate = vi.fn(async () => {
      throw new Error('rate_limited')
    })
    await expect(
      operatorAction(d, 'admin', {
        action: 'delivery.test',
        provider: 'resend' as const,
        recipient: 'me@example.com',
      }),
    ).rejects.toThrow('rate_limited')
    expect(d.fetch).not.toHaveBeenCalled()
  })
  it('sends email with a unique idempotency key and excludes recipient from audit', async () => {
    const d = deps()
    await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'resend' as const,
      recipient: 'me@example.com',
    })
    expect(d.fetch).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'Bearer private-provider-key',
          'Idempotency-Key': expect.any(String),
        }),
      }),
    )
    expect(JSON.stringify(vi.mocked(d.mutate).mock.calls)).not.toContain('me@example.com')
    expect(d.finishDelivery).toHaveBeenCalledWith(
      expect.any(String),
      'accepted',
      expect.stringContaining('not yet confirmed'),
    )
  })
  it('uses Kudosity Basic Auth and form-encoded SMS fields', async () => {
    const d = deps()
    d.provider = vi.fn(async () => ({
      provider: 'kudosity' as const,
      sender: 'Kudosity SB',
      encrypted_key: 'cipher',
      enabled: true,
    }))
    d.decrypt = vi.fn(() => JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    d.fetch = vi.fn(async () => Response.json({ error: { code: 'SUCCESS' }, message_id: 123 }))
    await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'kudosity',
      recipient: '+61498765432',
    })
    const [url, options] = vi.mocked(d.fetch).mock.calls[0]!
    expect(url).toBe('https://api.transmitsms.com/send-sms.json')
    expect(options?.headers).toEqual({
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from('key:secret').toString('base64')}`,
    })
    expect(Object.fromEntries(new URLSearchParams(options?.body as string))).toEqual({
      from: 'Kudosity SB',
      to: '61498765432',
      message: 'heard delivery check. No action is needed.',
    })
    expect(d.finishDelivery).toHaveBeenCalledWith(
      expect.any(String),
      'accepted',
      expect.any(String),
    )
  })
  it('treats a Kudosity API error inside HTTP 200 as failed', async () => {
    const d = deps()
    d.decrypt = vi.fn(() => JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    d.fetch = vi.fn(async () =>
      Response.json({ error: { code: 'AUTH_FAILED', description: 'sensitive detail' } }),
    )
    const result = await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'kudosity',
      recipient: '+61498765432',
    })
    expect(d.finishDelivery).toHaveBeenCalledWith(expect.any(String), 'failed', expect.any(String))
    expect(result.deliveryStatus).toBe('failed')
    expect(result.message).toContain('AUTH_FAILED')
    expect(result.message).not.toContain('sensitive detail')
  })
  it.each([
    ['BAD_CALLER_ID', 'BAD_CALLER_ID'],
    ['LEDGER_ERROR', 'insufficient credit'],
    ['FIELD_INVALID', 'international recipient number'],
    ['private-key', 'HTTP 400'],
  ])('records a safe Kudosity HTTP 400 reason for %s', async (code, expected) => {
    const d = deps()
    d.decrypt = vi.fn(() => JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    d.fetch = vi.fn(async () =>
      Response.json(
        {
          error: { code, description: 'Field "to" rejected: private-number' },
        },
        { status: 400 },
      ),
    )
    const result = await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'kudosity',
      recipient: '+61498765432',
    })
    expect(result.deliveryStatus).toBe('failed')
    expect(result.message).toContain(expected)
    expect(result.message).not.toContain('private-')
    expect(d.finishDelivery).toHaveBeenCalledWith(expect.any(String), 'failed', result.message)
    expect(d.fetch).toHaveBeenCalledTimes(1)
  })
  it('verifies credentials before saving them together encrypted and disables sending', async () => {
    const d = deps()
    d.fetch = vi.fn(async () =>
      Response.json({ error: { code: 'SUCCESS' }, result: { caller_ids: {} } }),
    )
    await operatorAction(d, 'admin', {
      action: 'kudosity.connect',
      apiKey: 'key',
      apiSecret: 'secret',
    })
    expect(d.encrypt).toHaveBeenCalledWith(JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    expect(d.mutate).toHaveBeenCalledWith('admin', 'provider.save', {
      provider: 'kudosity',
      sender: '',
      enabled: false,
      encrypted_key: 'encrypted',
    })
  })
  it('never overwrites credentials when connection validation fails', async () => {
    const d = deps()
    d.fetch = vi.fn(async () => Response.json({ error: { code: 'AUTH_FAILED' } }))
    await expect(
      operatorAction(d, 'admin', {
        action: 'kudosity.connect',
        apiKey: 'key',
        apiSecret: 'secret',
      }),
    ).rejects.toMatchObject({ status: 502 })
    expect(d.mutate).not.toHaveBeenCalled()
  })
  it('requires connection before sender selection and rejects numbers outside the account', async () => {
    const d = deps()
    d.provider = vi.fn(async () => null)
    const input = {
      action: 'provider.save',
      provider: 'kudosity',
      sender: '61412345678',
      enabled: true,
    }
    await expect(operatorAction(d, 'admin', input)).rejects.toMatchObject({ status: 400 })
    d.provider = deps().provider
    d.decrypt = vi.fn(() => JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    d.fetch = vi.fn(async () =>
      Response.json({ error: { code: 'SUCCESS' }, result: { caller_ids: {} } }),
    )
    await expect(operatorAction(d, 'admin', input)).rejects.toMatchObject({ status: 400 })
    expect(d.mutate).not.toHaveBeenCalled()
  })
  it('saves an account-listed business name with spaces', async () => {
    const d = deps()
    d.decrypt = vi.fn(() => JSON.stringify({ apiKey: 'key', apiSecret: 'secret' }))
    d.fetch = vi.fn(async () =>
      Response.json({
        error: { code: 'SUCCESS' },
        result: { caller_ids: { 'Business Name': ['Kudosity SB'] } },
      }),
    )
    await operatorAction(d, 'admin', {
      action: 'provider.save',
      provider: 'kudosity',
      sender: 'Kudosity SB',
      enabled: true,
    })
    expect(d.mutate).toHaveBeenCalledWith(
      'admin',
      'provider.save',
      expect.objectContaining({ sender: 'Kudosity SB' }),
    )
  })
  it('does not expose error bodies or retry uncertain sends', async () => {
    const d = deps()
    d.fetch = vi.fn(async () => new Response('secret-key recipient@example.com', { status: 401 }))
    const result = await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'resend' as const,
      recipient: 'me@example.com',
    })
    expect(result.message).toBe('Provider rejected the request (HTTP 401).')
    expect(d.fetch).toHaveBeenCalledTimes(1)
  })
  it.each([
    new Response(null, { status: 204 }),
    new Response('<html>error</html>', { headers: { 'content-type': 'text/html' } }),
    Response.json({}),
  ])('does not claim delivery when success has no message ID', async (response) => {
    const d = deps()
    d.fetch = vi.fn(async () => response)
    await operatorAction(d, 'admin', {
      action: 'delivery.test',
      provider: 'resend' as const,
      recipient: 'me@example.com',
    })
    expect(d.finishDelivery).toHaveBeenCalledWith(expect.any(String), 'unknown', expect.any(String))
  })
  it('rejects arbitrary destinations, content and invalid admin operations', async () => {
    const d = deps()
    for (const input of [
      {
        action: 'delivery.test',
        provider: 'resend' as const,
        recipient: 'me@example.com',
        url: 'https://evil.example',
      },
      { action: 'delivery.test', provider: 'kudosity' as const, recipient: '0412345678' },
      { action: 'invite.create', uses: -1 },
      { action: 'report.resolve', id: 1, resolution: ' ' },
    ]) {
      await expect(operatorAction(d, 'admin', input)).rejects.toMatchObject({ status: 400 })
    }
    expect(d.mutate).not.toHaveBeenCalled()
    expect(d.fetch).not.toHaveBeenCalled()
  })
})

it('does not blame credentials when saving a validated connection fails', async () => {
  const d = deps()
  d.fetch = vi.fn(async () =>
    Response.json({ error: { code: 'SUCCESS' }, result: { caller_ids: {} } }),
  )
  d.mutate = vi.fn(async () => {
    throw new Error('sensitive database detail')
  })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(
      operatorAction(d, 'admin', {
        action: 'kudosity.connect',
        apiKey: 'key',
        apiSecret: 'secret',
      }),
    ).rejects.toMatchObject({
      status: 500,
      message:
        'Kudosity accepted the connection, but heard could not save the settings. Try again shortly.',
    })
    expect(log).toHaveBeenCalledWith('Kudosity connection failed', { stage: 'settings_save' })
  } finally {
    log.mockRestore()
  }
})
