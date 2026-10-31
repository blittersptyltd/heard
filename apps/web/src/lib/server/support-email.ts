import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/** The public support address. Mail to it arrives through Resend receiving on heardme.app. */
export const SUPPORT_ADDRESS = 'support@heardme.app'
/** Where support mail is forwarded. */
export const SUPPORT_FORWARD_TO = 'admin@blitters.com'
const FORWARD_FROM = `heard support <${SUPPORT_ADDRESS}>`
const RESEND_API = 'https://api.resend.com'
/** Resend (Svix) rejects nothing older; we accept the same 5-minute window to block replays. */
const TOLERANCE_SECONDS = 5 * 60
/** Webhook payloads are metadata only; anything bigger is not from Resend. */
export const MAX_WEBHOOK_BYTES = 256 * 1024
/** Leaves headroom under the function limit; Resend retries a failed delivery. */
const STEP_TIMEOUT_MS = 8_000
/** Resend's attachment limit is 40 MB per email after encoding. */
const MAX_RAW_BYTES = 25 * 1024 * 1024

export type WebhookHeaders = {
  id: string | null
  timestamp: string | null
  signature: string | null
}

/**
 * Verifies a Resend webhook (Svix / Standard Webhooks): `v1,<base64 HMAC-SHA256>` over
 * `id.timestamp.body`, keyed by the base64 part of the `whsec_` secret. Use the raw body.
 */
export function verifyWebhook(
  body: string,
  headers: WebhookHeaders,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  if (key.length === 0) return false
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest()
  return signature.split(' ').some((entry) => {
    const [version, value] = entry.split(',', 2)
    if (version !== 'v1' || !value) return false
    const given = Buffer.from(value, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}

const ADDRESSES = z.array(z.string().max(1024)).max(500).optional()
const EVENT = z.object({
  type: z.string().max(100),
  data: z
    .object({
      email_id: z.string().max(200).optional(),
      from: z.string().max(1024).optional(),
      to: ADDRESSES,
      cc: ADDRESSES,
      bcc: ADDRESSES,
      received_for: ADDRESSES,
    })
    .passthrough()
    .optional(),
})

/** The bare address from `Name <a@b>` or `a@b`, lower-cased. */
export function bareAddress(value: string): string {
  const match = /<([^<>]+)>\s*$/.exec(value)
  return (match ? match[1]! : value).trim().toLowerCase()
}

export type SupportEmail = { emailId: string; from: string }

/** The received email to forward, or null when the event is not mail for the support address. */
export function supportEmailFrom(payload: unknown): SupportEmail | null {
  const parsed = EVENT.safeParse(payload)
  if (!parsed.success || parsed.data.type !== 'email.received' || !parsed.data.data) return null
  const { email_id: emailId, from = '', to, cc, bcc, received_for } = parsed.data.data
  if (!emailId || !/^[\w-]{1,200}$/.test(emailId)) return null
  const recipients = [...(to ?? []), ...(cc ?? []), ...(bcc ?? []), ...(received_for ?? [])]
  if (!recipients.some((r) => bareAddress(r) === SUPPORT_ADDRESS)) return null
  // Never forward our own mail back in: a loop guard for bounces and auto-replies.
  const sender = bareAddress(from)
  if (sender === SUPPORT_ADDRESS || sender === SUPPORT_FORWARD_TO) return null
  return { emailId, from: sender }
}

const RECEIVED = z
  .object({
    from: z.string().max(1024).nullish(),
    to: z.array(z.string()).nullish(),
    cc: z.array(z.string()).nullish(),
    subject: z.string().max(2000).nullish(),
    text: z.string().nullish(),
    created_at: z.string().max(100).nullish(),
    raw: z.object({ download_url: z.string().url() }).nullish(),
  })
  .passthrough()

export class ForwardError extends Error {
  constructor(
    readonly step: 'retrieve' | 'download' | 'send',
    readonly status: number | null,
  ) {
    super(`Support forward failed at ${step}${status ? ` (${status})` : ''}`)
  }
}

export type ForwardDeps = { fetch: typeof fetch; apiKey: string }

/** A header line safe to show: no line breaks, bounded length. */
const line = (value: string | null | undefined) =>
  (value ?? '').replace(/[\r\n]+/g, ' ').slice(0, 500)
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * Forwards one received email to the support inbox: a short summary with the original text,
 * Reply-To set to the sender, and the untouched original attached as an .eml file (with its own
 * attachments). The Idempotency-Key makes Resend's webhook retries send it only once.
 */
export async function forwardSupportEmail(
  email: SupportEmail,
  deps: ForwardDeps,
): Promise<{ id: string | null }> {
  const auth = { Authorization: `Bearer ${deps.apiKey}` }
  const got = await deps.fetch(
    `${RESEND_API}/emails/receiving/${encodeURIComponent(email.emailId)}?html_format=cid`,
    { headers: auth, redirect: 'error', signal: AbortSignal.timeout(STEP_TIMEOUT_MS) },
  )
  if (!got.ok) throw new ForwardError('retrieve', got.status)
  const parsed = RECEIVED.safeParse(await got.json().catch(() => null))
  if (!parsed.success) throw new ForwardError('retrieve', null)
  const received = parsed.data

  let attachments: { filename: string; content: string; content_type: string }[] | undefined
  if (received.raw?.download_url) {
    const raw = await deps.fetch(received.raw.download_url, {
      redirect: 'error',
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    })
    if (!raw.ok) throw new ForwardError('download', raw.status)
    const bytes = Buffer.from(await raw.arrayBuffer())
    if (bytes.length <= MAX_RAW_BYTES)
      attachments = [
        {
          filename: 'original-message.eml',
          content: bytes.toString('base64'),
          content_type: 'message/rfc822',
        },
      ]
  }

  const subject = line(received.subject) || '(no subject)'
  const from = line(received.from) || email.from
  const summary = [
    `Sent to ${SUPPORT_ADDRESS}. Reply to answer ${email.from} directly.`,
    '',
    `From: ${from}`,
    `To: ${line((received.to ?? []).join(', '))}`,
    ...(received.cc?.length ? [`Cc: ${line(received.cc.join(', '))}`] : []),
    `Subject: ${subject}`,
    ...(received.created_at ? [`Received: ${line(received.created_at)}`] : []),
    '',
    attachments
      ? 'The original message, with any attachments, is attached.'
      : 'The original message was too large to attach; open it in Resend → Emails → Receiving.',
  ].join('\n')
  const original = (received.text ?? '').slice(0, 200_000)
  const text = original ? `${summary}\n\n----- Original message -----\n\n${original}` : summary
  const html = `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(text)}</pre>`

  const sent = await deps.fetch(`${RESEND_API}/emails`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    headers: {
      ...auth,
      'Content-Type': 'application/json',
      'Idempotency-Key': `support-forward/${email.emailId}`,
    },
    body: JSON.stringify({
      from: FORWARD_FROM,
      to: [SUPPORT_FORWARD_TO],
      reply_to: email.from,
      subject: `[heard support] ${subject}`,
      text,
      html,
      attachments,
      tags: [{ name: 'category', value: 'support_forward' }],
    }),
  })
  if (!sent.ok) throw new ForwardError('send', sent.status)
  const result = (await sent.json().catch(() => null)) as { id?: unknown } | null
  return { id: typeof result?.id === 'string' ? result.id : null }
}
