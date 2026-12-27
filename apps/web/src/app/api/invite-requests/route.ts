import { NextResponse, type NextRequest } from 'next/server'
import { INVITE_REQUEST_SCHEMA } from '@/lib/invite-request-schema'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { serverEnv } from '@/lib/server/env'
import { ownerSite } from '@/lib/server/owner-site'
import { hashIp } from '@/lib/server/signup'

function reply(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
export async function POST(req: NextRequest) {
  if (!req.headers.get('content-type')?.includes('application/json'))
    return reply({ error: 'invalid_input' }, 415)
  const raw = await req.text()
  if (raw.length > 8192) return reply({ error: 'invalid_input' }, 413)
  let input: unknown
  try {
    input = JSON.parse(raw)
  } catch {
    return reply({ error: 'invalid_input' }, 400)
  }
  const parsed = INVITE_REQUEST_SCHEMA.safeParse(input)
  if (!parsed.success) return reply({ error: 'invalid_input' }, 400)
  try {
    if ((await ownerSite())?.requests === false) return reply({ error: 'requests_closed' }, 403)
    const ip =
      req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('x-real-ip') ||
      'unknown'
    const { name, email, reason } = parsed.data
    const { data, error } = await createAdminClient().rpc('submit_invite_request', {
      p_ip_hash: hashIp(ip, serverEnv().IP_HASH_SALT),
      p_name: name,
      p_email: email,
      p_reason: reason,
    })
    if (error) throw new Error('request_write_failed')
    if (data === false) return reply({ error: 'rate_limited' }, 429)
    if (data !== true) throw new Error('request_write_failed')
    // Same response for new and existing emails; no registration or delivery before approval.
    return reply({ received: true }, 202)
  } catch {
    console.error('invite request failed', { kind: 'service_error' })
    return reply({ error: 'server_error' }, 503)
  }
}
