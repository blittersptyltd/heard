import { it, expect, vi } from 'vitest'
import { kudosityDelivery, kudositySenders } from './kudosity'
it('loads all account sender IDs in one authenticated GET and preserves business names', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      error: { code: 'SUCCESS', description: 'OK' },
      result: {
        caller_ids: {
          'Virtual Number': [61412345678, '+61423456789'],
          'Business Name': ['Heard', 'Kudosity SB'],
          'Mobile Number': ['61412345678', 61434567890],
        },
      },
    }),
  )
  expect(await kudositySenders({ apiKey: 'key', apiSecret: 'secret' }, fetcher)).toEqual([
    '61412345678',
    '+61423456789',
    'Heard',
    'Kudosity SB',
    '61434567890',
  ])
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.transmitsms.com/get-sender-ids.json',
    expect.objectContaining({
      method: 'GET',
      headers: expect.objectContaining({
        Authorization: `Basic ${Buffer.from('key:secret').toString('base64')}`,
      }),
    }),
  )
})

it.each([{}, [], { 'Business Name': [] }])('accepts an empty sender list', async (caller_ids) => {
  const fetcher = vi.fn(async () =>
    Response.json({ error: { code: 'SUCCESS' }, result: { caller_ids } }),
  )
  expect(await kudositySenders({ apiKey: 'key', apiSecret: 'secret' }, fetcher)).toEqual([])
})
it('rejects non-JSON and failed HTTP responses without leaking their bodies', async () => {
  for (const response of [
    new Response('secret', { status: 401 }),
    new Response('<html>secret</html>'),
  ]) {
    await expect(
      kudositySenders(
        { apiKey: 'key', apiSecret: 'secret' },
        vi.fn(async () => response),
      ),
    ).rejects.toThrow(/Kudosity (denied access|returned an unexpected response format)/)
  }
})

it('distinguishes network, JSON, provider and schema failures without exposing response values', async () => {
  const credentials = { apiKey: 'private-key', apiSecret: 'private-secret' }
  const fixtures = [
    {
      response: new Response('private-secret', { headers: { 'content-type': 'application/json' } }),
      kind: 'json',
    },
    {
      response: Response.json({ error: { code: 'private-secret', description: 'private-key' } }),
      kind: 'provider',
    },
    {
      response: Response.json({ error: { code: 'SUCCESS' }, numbers: 'private-secret' }),
      kind: 'schema',
    },
  ]
  for (const { response, kind } of fixtures) {
    await expect(
      kudositySenders(
        credentials,
        vi.fn(async () => response),
      ),
    ).rejects.toMatchObject({ kind })
  }
  await expect(
    kudositySenders(
      credentials,
      vi.fn(async () => {
        throw new Error('private-secret')
      }),
    ),
  ).rejects.toMatchObject({
    kind: 'network',
    message: 'Could not reach Kudosity. Try again shortly.',
  })
})

it.each([
  [{ delivered: 0, pending: 1, bounced: 0 }, 'pending'],
  [{ delivered: 1, pending: 0, bounced: 0 }, 'delivered'],
  [{ delivered: 0, pending: 0, bounced: 1 }, 'failed'],
] as const)('reads the single-recipient delivery report %j', async (delivery_stats, expected) => {
  const fetcher = vi.fn(async () =>
    Response.json({
      message_id: 321,
      error: { code: 'SUCCESS' },
      delivery_stats,
    }),
  )
  expect(await kudosityDelivery({ apiKey: 'key', apiSecret: 'secret' }, 321, fetcher)).toBe(
    expected,
  )
  expect(fetcher).toHaveBeenCalledWith(
    'https://api.transmitsms.com/get-sms.json',
    expect.objectContaining({ method: 'POST', body: new URLSearchParams({ message_id: '321' }) }),
  )
})
