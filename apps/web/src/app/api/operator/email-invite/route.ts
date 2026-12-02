import { NextResponse, type NextRequest } from 'next/server'
import { authorizeOperator } from '@/lib/server/operator-access'
import { OperatorError } from '@/lib/server/operator'
import { sendEmailInvite } from '@/lib/server/invites'
import { emailInviteDeps } from '@/lib/server/email-invite-deps'

export async function POST(req: NextRequest) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  try {
    const actor = await authorizeOperator(req)
    if (!req.headers.get('content-type')?.includes('application/json'))
      return reply({ error: 'invalid_input' }, 415)
    const body: unknown = await req.json().catch(() => null)
    const result = await sendEmailInvite(emailInviteDeps(), actor, body)
    return reply('sent' in result ? { sent: true } : { error: result.error }, result.status)
  } catch (error) {
    if (error instanceof OperatorError) return reply({ error: error.message }, error.status)
    return reply({ error: 'email_unavailable' }, 503)
  }
}
