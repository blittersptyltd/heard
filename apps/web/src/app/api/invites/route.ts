import { NextResponse, type NextRequest } from 'next/server'
import { createHmac, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { operatorDeps } from '@/lib/server/operator-deps'
import { decryptSecret } from '@/lib/server/secrets'
import { serverEnv } from '@/lib/server/env'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import {
  createInvite,
  listInvites,
  revokeInvite,
  sendEmailInvite,
  type EmailInviteDeps,
  type InviteRow,
} from '@/lib/server/invites'

function realDeps(): EmailInviteDeps {
  const db = createAdminClient()
  return {
    async listMine(userId) {
      const { data, error } = await db
        .from('invites')
        .select('code, created_by, uses_left, expires_at, created_at')
        .eq('created_by', userId)
        .order('created_at', { ascending: false })
      if (error) throw new Error(`invites select: ${error.message}`)
      return (data ?? []) as InviteRow[]
    },
    async insert(row) {
      const { error } = await db.from('invites').insert(row)
      if (error) throw new Error(`invites insert: ${error.message}`)
    },
    async remove(userId, code) {
      const { data, error } = await db
        .from('invites')
        .update({ uses_left: 0 })
        .eq('created_by', userId)
        .eq('code', code)
        .select('code')
      if (error) throw new Error(`invites delete: ${error.message}`)
      return (data ?? []).length > 0
    },
    tokenFor: (userId, email, requestId) =>
      createHmac('sha256', serverEnv().APP_ENCRYPTION_KEY)
        .update(JSON.stringify(['email-invite', userId, email, requestId]))
        .digest('hex'),
    async sendEmail(email, token, userId) {
      const config = await operatorDeps().provider('resend')
      const origin = serverEnv().ACCOUNT_SECURITY_APP_URL
      if (!config?.enabled || !origin) throw new Error('email_unavailable')
      const link = new URL('/signup', origin)
      link.searchParams.set('invite', token)
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: {
          Authorization: `Bearer ${decryptSecret(config.encrypted_key).trim()}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `heard-invite-${token}`,
        },
        body: JSON.stringify({
          from: config.sender,
          to: [email],
          subject: 'You’re invited to Heard',
          text: `${userId} has invited you to Heard.\n\nJoin them here:\n${link}\n\nChoose a username and password to get started. This invitation expires in seven days. If you weren’t expecting it, you can ignore this email.`,
        }),
      })
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        throw new Error('email_unavailable')
      const body = await response.text()
      if (!body || !z.object({ id: z.string().min(1) }).safeParse(JSON.parse(body)).success)
        throw new Error('email_unavailable')
    },
    makeCode: () => `heard-${randomBytes(4).toString('hex')}`,
    now: () => new Date(),
  }
}

/** The member's live invite codes. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    return NextResponse.json({ invites: await listInvites(realDeps(), me) })
  } catch (error) {
    console.error('invites list failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}

/** Mint a new code for the member. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    // Existing code-link clients can finish their flow; the current UI sends email invitations.
    if (req.headers.get('content-type')?.includes('application/json')) {
      let body: unknown
      try {
        body = await req.json()
      } catch {
        return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
      }
      const result = await sendEmailInvite(realDeps(), me, body)
      return NextResponse.json('sent' in result ? { sent: true } : { error: result.error }, {
        status: result.status,
      })
    }
    const out = await createInvite(realDeps(), me)
    if (out.status === 201) return NextResponse.json({ invite: out.invite }, { status: 201 })
    return NextResponse.json({ error: out.error }, { status: out.status })
  } catch (error) {
    console.error('invite create failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}

/** Revoke one of the member's own codes. */
export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const code = req.nextUrl.searchParams.get('code')?.trim() ?? ''
  if (!code) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const removed = await revokeInvite(realDeps(), me, code)
    return NextResponse.json({ ok: removed }, { status: removed ? 200 : 404 })
  } catch (error) {
    console.error('invite revoke failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
