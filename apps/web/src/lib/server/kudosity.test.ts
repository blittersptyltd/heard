import { it, expect, vi } from 'vitest'
import { kudositySenders } from './kudosity'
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
    ).rejects.toThrow('kudosity_unavailable')
  }
})
