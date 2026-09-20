import { NextResponse, type NextRequest } from 'next/server'
import { randomBytes } from 'node:crypto'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import {
  createInvite,
  listInvites,
  revokeInvite,
  type InviteDeps,
  type InviteRow,
} from '@/lib/server/invites'

function realDeps(): InviteDeps {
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
        .delete()
        .eq('created_by', userId)
        .eq('code', code)
        .select('code')
      if (error) throw new Error(`invites delete: ${error.message}`)
      return (data ?? []).length > 0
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
