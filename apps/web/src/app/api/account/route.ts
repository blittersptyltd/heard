import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { realAgentDeps } from '@/lib/server/agent-deps'
import { agentAction } from '@/lib/server/agents'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { forgetLiven } from '@/lib/server/liven-account'

/**
 * Removes everything the heard service holds about the caller: their agents are
 * revoked, their invite codes go, and their rows disappear. Reports they filed
 * stay (safety records), with the reporter id kept. The Matrix account itself is
 * deactivated by the client afterwards, with the person's password.
 */
export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const deps = realAgentDeps()
    for (const agent of await deps.listByOwner(me)) {
      if (!agent.revoked_at)
        await agentAction(deps, {
          actorUserId: me,
          agentUserId: agent.matrix_user_id,
          action: 'revoke',
        }).catch(() => undefined)
    }
    await forgetLiven(me)
    const db = createAdminClient()
    const local = process.env.NEXT_PUBLIC_SERVER_NAME
    if (local && me.endsWith(':' + local)) {
      const name = me.slice(1, -local.length - 1)
      await db
        .from('activitypub_subscriptions')
        .update({ state: 'revoked', due_at: new Date().toISOString() })
        .eq('reader', name)
        .in('state', ['pending', 'requested', 'accepted'])
        .throwOnError()
      await db
        .from('activitypub_pilot')
        .update({ enabled: false })
        .eq('username', name)
        .throwOnError()
      await db
        .from('activitypub_boosts')
        .update({ withdrawn: true })
        .eq('publisher', name)
        .eq('withdrawn', false)
        .throwOnError()
    }
    await db.from('profile_oauth_grants').delete().eq('owner_id', me).throwOnError()
    await db.from('post_bookmarks').delete().eq('user_id', me).throwOnError()
    const listing = await db.from('ai_directory').delete().eq('user_id', me)
    if (listing.error) throw new Error('Could not remove AI listing.')
    const approvals = await db.from('device_approval_requests').delete().eq('user_id', me)
    if (approvals.error) throw new Error('Could not remove device approval requests.')
    await db.from('agents').delete().eq('owner_user_id', me)
    await db.from('invites').delete().eq('created_by', me)
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('account delete failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
