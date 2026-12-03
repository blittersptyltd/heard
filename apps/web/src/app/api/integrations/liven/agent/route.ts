import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { oauthResponse, boundedText, issuerEnabled } from '@/lib/server/profile-oauth'
import { agentsFor, connection, ConnectionError, liveRead } from '@/lib/server/liven-account'
import { createAdminClient } from '@/lib/server/supabase-admin'
const request = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('refresh'),
    revision: z
      .string()
      .regex(/^persona-v1:[a-f0-9]{64}$/)
      .optional(),
  }),
  z.strictObject({
    action: z.literal('detail'),
    section: z.enum(['identity', 'voice', 'personality', 'appearance', 'boundaries']),
  }),
  z.strictObject({ action: z.literal('profile'), revision: z.uuid().optional() }),
])
export async function POST(req: NextRequest) {
  try {
    if (!issuerEnabled(req)) return oauthResponse({ linked: false }, 404)
    const agent = await whoIs(req)
    if (!agent?.startsWith('@ai.')) return oauthResponse({ error: 'Agent session required.' }, 403)
    const v = request.safeParse(JSON.parse((await boundedText(req, 2048)) || 'null'))
    if (!v.success) return oauthResponse({ error: 'Invalid request.' }, 400)
    const rows = createAdminClient().from('liven_character_agents')
    const { data: link } = await rows
      .select('*,liven_account_connections!inner(owner_id)')
      .eq('agent_id', agent)
      .maybeSingle()
      .throwOnError()
    if (!link) return oauthResponse({ linked: false })
    const owner = link.liven_account_connections.owner_id
    if (!(await agentsFor(owner)).includes(agent)) return oauthResponse({ linked: false })
    const c = await connection(owner)
    if (!c || c.id !== link.connection_id) return oauthResponse({ linked: false })
    const action = v.data.action
    if (
      (action === 'detail' && link.mode !== 'on-demand') ||
      (action === 'profile' && (!link.sync_profile || agent.startsWith('@ai.hm_')))
    )
      return oauthResponse({ error: 'Disabled for this agent.' }, 403)
    const common = {
      linked: true,
      mode: link.mode,
      syncProfile: link.sync_profile,
      character: link.character_id,
    }
    let data
    if (action === 'refresh' && link.mode === 'on-demand') {
      await liveRead(c, { action: 'status', character: link.character_id })
      return oauthResponse(common)
    }
    if (v.data.action === 'refresh')
      data = await liveRead(c, {
        action: 'compact',
        character: link.character_id,
        revision: v.data.revision,
      })
    else data = await liveRead(c, { ...v.data, character: link.character_id })
    const { data: stillLinked } = await rows
      .update({ last_read: new Date().toISOString() })
      .match({
        connection_id: c.id,
        character_id: link.character_id,
        agent_id: agent,
        mode: link.mode,
        sync_profile: link.sync_profile,
      })
      .select('agent_id')
      .maybeSingle()
      .throwOnError()
    return oauthResponse(stillLinked ? { ...common, ...data } : { linked: false })
  } catch (e) {
    return oauthResponse(
      { error: 'Liven context is unavailable.' },
      e instanceof ConnectionError ? e.status : 503,
    )
  }
}
