import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { controlRoomOwner } from '@/lib/server/agent-connector'
const headers = { 'Cache-Control': 'no-store' }
export async function POST(req: NextRequest) {
  try {
    const target = await whoIs(req)
    if (!target) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    const raw = await req.text()
    if (raw.length > 1024) throw new Error('Too large')
    const { roomId } = z
      .strictObject({ roomId: z.string().startsWith('!').max(255) })
      .parse(JSON.parse(raw))
    const result = await fetch(
      `${serverEnv().HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`,
      {
        headers: { Authorization: req.headers.get('authorization')! },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      },
    )
    if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
      throw new Error('Room unavailable')
    const owner = controlRoomOwner(await result.json(), target)
    if (!owner) throw new Error('Not a management room')
    const db = createAdminClient()
    const { data: agent, error: agentError } = await db
      .from('agents')
      .select('owner_user_id,revoked_at')
      .eq('matrix_user_id', target)
      .maybeSingle()
    if (agentError) throw agentError
    if (agent) {
      if (agent.owner_user_id !== owner || agent.revoked_at) throw new Error('Agent access changed')
    } else {
      const { data: persona, error: personaError } = await db
        .from('persona_registrations')
        .select('username')
        .eq('username', target.slice(1).split(':')[0])
        .maybeSingle()
      if (personaError || !persona) throw new Error('Not a registered agent')
    }
    const { error } = await createAdminClient()
      .from('liven_connector_bindings')
      .upsert({
        target_user_id: target,
        owner_user_id: owner,
        room_id: roomId,
        verified_until: new Date(Date.now() + 120000).toISOString(),
      })
    if (error) throw error
    return NextResponse.json({ connected: true }, { headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not verify agent connection' },
      { status: 403, headers },
    )
  }
}
