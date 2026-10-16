import 'server-only'
import { z } from 'zod'

const CREDENTIALS = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1)
    .max(512)
    .regex(/^[^:\s]+$/),
  apiSecret: z.string().trim().min(1).max(512).regex(/^\S+$/),
})
export function kudosityCredentials(value: unknown) {
  return CREDENTIALS.parse(value)
}
export function kudosityAuthorization(value: unknown): string {
  const credentials = kudosityCredentials(value)
  return `Basic ${Buffer.from(`${credentials.apiKey}:${credentials.apiSecret}`).toString('base64')}`
}
/** Only owned numbers, never the numbers offered for lease. No credentials in returned errors. */
export async function kudositySenders(
  credentials: unknown,
  fetchImpl: typeof fetch,
): Promise<string[]> {
  const authorization = kudosityAuthorization(credentials)
  const numbers = new Set<string>()
  for (let page = 1; page <= 100; page++) {
    const response = await fetchImpl(
      `https://api.transmitsms.com/get-numbers.json?filter=owned&page=${page}&max=100`,
      {
        headers: { Authorization: authorization, Accept: 'application/json' },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      },
    )
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('kudosity_unavailable')
    const parsed = z
      .object({
        error: z.object({ code: z.literal('SUCCESS') }),
        numbers: z.array(
          z.object({
            number: z
              .union([z.string(), z.number().int().positive()])
              .transform(String)
              .pipe(z.string().regex(/^\d{3,15}$/)),
          }),
        ),
        page: z.object({
          count: z.number().int().min(0).max(100),
          number: z.number().int().positive(),
        }),
      })
      .safeParse(await response.json())
    if (!parsed.success || parsed.data.page.number !== page)
      throw new Error('kudosity_invalid_response')
    for (const item of parsed.data.numbers) numbers.add(item.number)
    if (page >= parsed.data.page.count) return [...numbers]
  }
  throw new Error('kudosity_too_many_pages')
}
