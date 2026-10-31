import { NextResponse, type NextRequest } from 'next/server'
import {
  ForwardError,
  MAX_WEBHOOK_BYTES,
  forwardSupportEmail,
  supportEmailFrom,
  verifyWebhook,
} from '@/lib/server/support-email'

export const runtime = 'nodejs'
export const maxDuration = 30
const HEADERS = { 'Cache-Control': 'no-store' }
const reply = (body: Record<string, unknown>, status = 200) =>
  NextResponse.json(body, { status, headers: HEADERS })

/**
 * Resend receiving webhook (`email.received`). Mail to support@heardme.app is forwarded to the
 * support inbox; every other event or recipient is acknowledged and ignored. Never logs secrets,
 * addresses or message content.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.RESEND_INBOUND_WEBHOOK_SECRET
  const apiKey = process.env.RESEND_INBOUND_API_KEY
  if (!secret || !apiKey) {
    console.error('Support email forwarding is not configured')
    // 503 so Resend keeps retrying until the env vars are set.
    return reply({ error: 'not_configured' }, 503)
  }
  const length = Number(req.headers.get('content-length') ?? 0)
  if (length > MAX_WEBHOOK_BYTES) return reply({ error: 'too_large' }, 413)
  const body = await req.text()
  if (body.length > MAX_WEBHOOK_BYTES) return reply({ error: 'too_large' }, 413)
  const valid = verifyWebhook(
    body,
    {
      id: req.headers.get('svix-id'),
      timestamp: req.headers.get('svix-timestamp'),
      signature: req.headers.get('svix-signature'),
    },
    secret,
  )
  if (!valid) return reply({ error: 'invalid_signature' }, 401)

  let payload: unknown = null
  try {
    payload = JSON.parse(body)
  } catch {
    return reply({ ignored: true })
  }
  const email = supportEmailFrom(payload)
  if (!email) return reply({ ignored: true })
  try {
    const { id } = await forwardSupportEmail(email, { fetch, apiKey })
    return reply({ forwarded: true, id })
  } catch (err) {
    // A 5xx makes Resend retry; the Idempotency-Key keeps a retry from sending twice.
    const step = err instanceof ForwardError ? `${err.step} ${err.status ?? ''}`.trim() : 'error'
    console.error(`Support email forward failed: ${step}`)
    return reply({ error: 'forward_failed' }, 502)
  }
}
