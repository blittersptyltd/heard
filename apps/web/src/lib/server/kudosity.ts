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
export class KudosityError extends Error {
  constructor(
    readonly kind: string,
    message: string,
    readonly httpStatus?: number,
    readonly fields?: string[],
  ) {
    super(message)
  }
}

const SENDER_ID = z.union([
  z
    .string()
    .trim()
    .min(1)
    .max(254)
    .regex(/^[ -~]+$/),
  z.number().int().positive().transform(String),
])
const SENDER_LIST = z.object({
  error: z.object({ code: z.literal('SUCCESS') }),
  result: z.object({
    caller_ids: z.union([z.record(z.string(), z.array(SENDER_ID)), z.tuple([])]),
  }),
})

export async function kudositySenders(
  credentials: unknown,
  fetchImpl: typeof fetch,
): Promise<string[]> {
  const authorization = kudosityAuthorization(credentials)
  let response: Response
  try {
    response = await fetchImpl('https://api.transmitsms.com/get-sender-ids.json', {
      method: 'GET',
      headers: { Authorization: authorization, Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    throw new KudosityError('network', 'Could not reach Kudosity. Try again shortly.')
  }
  if (!response.ok)
    throw new KudosityError(
      'http',
      response.status === 401 || response.status === 403
        ? `Kudosity denied access (HTTP ${response.status}). Check the API key, secret and account API restrictions.`
        : `Kudosity returned HTTP ${response.status}. Try again shortly.`,
      response.status,
    )
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json'))
    throw new KudosityError(
      'content_type',
      'Kudosity returned an unexpected response format. This does not confirm a credential problem.',
      response.status,
    )
  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new KudosityError('json', 'Kudosity returned invalid JSON.', response.status)
  }
  const result = z.object({ error: z.object({ code: z.string() }) }).safeParse(body)
  if (result.success && result.data.error.code !== 'SUCCESS')
    throw new KudosityError(
      'provider',
      'Kudosity rejected the sender ID lookup. Check account API permissions and restrictions.',
      response.status,
    )
  const parsed = SENDER_LIST.safeParse(body)
  if (!parsed.success)
    throw new KudosityError(
      'schema',
      'Kudosity returned an unexpected sender ID list.',
      response.status,
      parsed.error.issues.map((issue) => `${issue.path.slice(0, 2).join('.')}:${issue.code}`),
    )
  return [...new Set(Object.values(parsed.data.result.caller_ids).flat())]
}

// Provider descriptions can contain recipients or credentials. Return only known diagnostics.
const SMS_REJECTIONS = new Map([
  [
    'BAD_CALLER_ID',
    'Check that the selected sender ID is active and approved for this destination.',
  ],
  ['LEDGER_ERROR', 'The Kudosity account has insufficient credit.'],
  ['NO_ACCESS', 'Check that this API key can send SMS.'],
  ['AUTH_FAILED', 'Check the saved API key and secret.'],
  ['AUTH_FAILED_NO_DATA', 'Kudosity did not receive credentials.'],
  ['OVER_LIMIT', 'The Kudosity request limit was reached.'],
  ['FIELD_INVALID', 'A send field has an invalid value.'],
  ['FIELD_EMPTY', 'A required send field is empty.'],
])

export function kudositySendRejection(code: unknown, description: unknown, httpStatus: number) {
  const reason = typeof code === 'string' ? SMS_REJECTIONS.get(code) : undefined
  if (!reason)
    return `Kudosity rejected the SMS (HTTP ${httpStatus}). Check the request in Kudosity.`
  // Only identify fields we actually send, never quote a value from the response.
  const field =
    (code === 'FIELD_INVALID' || code === 'FIELD_EMPTY') && typeof description === 'string'
      ? /\bfield\s+["']?(from|to|message)\b/i.exec(description)?.[1]?.toLowerCase()
      : undefined
  const hint =
    field === 'from'
      ? 'Check the selected sender ID.'
      : field === 'to'
        ? 'Check the international recipient number.'
        : field === 'message'
          ? 'Kudosity rejected the message text.'
          : reason
  return `Kudosity rejected the SMS (${code}). ${hint}`
}

/** Each security code is sent to exactly one recipient. Only expose its delivery state. */
export async function kudosityDelivery(credentials: unknown, messageId: number, fetcher = fetch) {
  const response = await fetcher('https://api.transmitsms.com/get-sms.json', {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: kudosityAuthorization(credentials),
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ message_id: String(messageId) }),
  })
  if (!response.ok) throw new Error('sms_delivery_unavailable')
  const result = z
    .object({
      message_id: z.literal(messageId),
      error: z.object({ code: z.literal('SUCCESS') }),
      delivery_stats: z.object({ delivered: z.number(), bounced: z.number(), pending: z.number() }),
    })
    .parse(await response.json())
  if (result.delivery_stats.delivered === 1) return 'delivered'
  if (result.delivery_stats.bounced === 1) return 'failed'
  return 'pending'
}
