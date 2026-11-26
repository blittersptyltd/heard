import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const headers = { 'Cache-Control': 'no-store' }
/** The persona authenticates itself and nominates its locally configured manager.
 * The manager still has to consent to Liven linking; social turns get no tools or authority. */
export async function POST(req: NextRequest) {
  try {
    const target = await whoIs(req)
    if (!target || !target.startsWith('@ai.') || /^@ai\.hm_[a-f0-9]{20}:/.test(target))
      return NextResponse.json({ error: 'unauthorised' }, { status: 403, headers })
    const raw = await req.text()
    if (raw.length > 1024) throw new Error('Too large')
    const { ownerUserId } = z
      .strictObject({
        ownerUserId: z
          .string()
          .regex(/^@[^:]+:[^\s]+$/)
          .max(255),
      })
      .parse(JSON.parse(raw))
    if (ownerUserId === target || ownerUserId.startsWith('@ai.')) throw new Error('Invalid manager')
    const db = createAdminClient()
    const { data: persona, error } = await db
      .from('persona_registrations')
      .select('username')
      .eq('username', target.slice(1).split(':')[0])
      .maybeSingle()
    if (error || !persona) throw new Error('Not registered')
    // Do not let this path bypass a revoked or differently owned managed-agent registration.
    const { data: agent, error: agentError } = await db
      .from('agents')
      .select('owner_user_id,revoked_at')
      .eq('matrix_user_id', target)
      .maybeSingle()
    if (agentError || (agent && (agent.revoked_at || agent.owner_user_id !== ownerUserId)))
      throw new Error('Access changed')
    const saved = await db
      .from('liven_social_bindings')
      .upsert({
        target_user_id: target,
        owner_user_id: ownerUserId,
        verified_until: new Date(Date.now() + 120000).toISOString(),
      })
    if (saved.error) throw saved.error
    return NextResponse.json({ connected: true }, { headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not verify social profile connection' },
      { status: 403, headers },
    )
  }
}
