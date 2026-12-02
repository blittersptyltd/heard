import { it, expect, vi } from 'vitest'
import { kudosityDelivery, kudositySenders } from './kudosity'
it('collects owned numbers across pages and normalizes numeric values', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        error: { code: 'SUCCESS' },
        page: { number: 1, count: 2 },
        numbers: [{ number: 61412345678 }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        error: { code: 'SUCCESS' },
        page: { number: 2, count: 2 },
        numbers: [{ number: '61412345679' }],
      }),
    )
  expect(await kudositySenders({ apiKey: 'key', apiSecret: 'secret' }, fetcher)).toEqual([
    '61412345678',
    '61412345679',
  ])
  expect(fetcher.mock.calls[1]?.[0]).toContain('filter=owned&page=2')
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

it('accepts account-approved alphanumeric senders alongside numeric senders', async () => {
  const senders = Array.from({ length: 22 }, (_, i) => ({ number: String(61412345000 + i) }))
  senders.push({ number: 'Heard' }, { number: '+61412345678' })
  const fetcher = vi.fn(async () =>
    Response.json({ error: { code: 'SUCCESS' }, page: { count: 1, number: 1 }, numbers: senders }),
  )
  const result = await kudositySenders({ apiKey: 'key', apiSecret: 'secret' }, fetcher)
  expect(result).toHaveLength(24)
  expect(result).toContain('Heard')
  expect(result).toContain('+61412345678')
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
