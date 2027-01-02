import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { createInvite, listInvites, revokeInvite, sendDirectInvite } from '@/lib/server/invites'
import { inviteDeps, pendingInvitations } from '@/lib/server/invite-deps'

/** The member's live invite codes. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    if (req.nextUrl.searchParams.has('pending')) {
      return NextResponse.json(
        { pending: await pendingInvitations(me) },
        { headers: { 'Cache-Control': 'private, no-store' } },
      )
    }
    return NextResponse.json({ invites: await listInvites(inviteDeps(), me) })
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
    // Existing code-link clients can finish their flow; the current UI sends single-use invitations.
    if (req.headers.get('content-type')?.includes('application/json')) {
      let body: unknown
      try {
        body = await req.json()
      } catch {
        return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
      }
      const result = await sendDirectInvite(inviteDeps(), me, body)
      return NextResponse.json(
        'sent' in result ? { sent: true, unlisted: result.unlisted } : { error: result.error },
        {
          status: result.status,
        },
      )
    }
    const out = await createInvite(inviteDeps(), me)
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
    const removed = await revokeInvite(inviteDeps(), me, code)
    return NextResponse.json({ ok: removed }, { status: removed ? 200 : 404 })
  } catch (error) {
    console.error('invite revoke failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
