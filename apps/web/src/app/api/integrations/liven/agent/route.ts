import type { NextRequest } from 'next/server'
import { z } from 'zod'
import {
  discoverProduction,
  callProduction,
  productionRequest,
} from '@/lib/server/liven-production'
import { whoIs } from '@/lib/server/matrix-auth'
import { oauthResponse, boundedText, issuerEnabled } from '@/lib/server/profile-oauth'
import {
  agentsFor,
  permittedChat,
  connection,
  ConnectionError,
  liveRead,
} from '@/lib/server/liven-account'
import { createAdminClient } from '@/lib/server/supabase-admin'
export const maxDuration = 60
const request = z.discriminatedUnion('action', [
  discoverProduction,
  callProduction,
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
    const v = request.safeParse(JSON.parse((await boundedText(req, 128 * 1024)) || 'null'))
    if (!v.success) return oauthResponse({ error: 'Invalid request.' }, 400)
    const rows = createAdminClient().from('liven_character_agents')
    const { data: link } = await rows
      .select(
        '*,liven_account_connections!inner(owner_id),recipient:liven_character_chats!inner(agent_id,chat),chats:liven_character_chats(agent_id,chat)',
      )
      .eq('recipient.agent_id', agent)
      .maybeSingle()
      .throwOnError()
    if (!link) return oauthResponse({ linked: false })
    const owner = link.liven_account_connections.owner_id
    const role = permittedChat(link.chats, agent, await agentsFor(owner, agent))
    if (!role) return oauthResponse({ linked: false })
    const membership = link.recipient[0].chat
    const syncProfile = role === 'social' && link.sync_profile
    const c = await connection(owner)
    if (!c || c.id !== link.connection_id) return oauthResponse({ linked: false })
    const action = v.data.action
    if (
      (action === 'detail' && link.mode !== 'on-demand') ||
      (action === 'profile' && !syncProfile)
    )
      return oauthResponse({ error: 'Disabled for this agent.' }, 403)
    const common = {
      linked: true,
      mode: link.mode,
      syncProfile,
      character: link.character_id,
    }
    let data
    const production = v.data.action === 'tools' || v.data.action === 'call'
    if (v.data.action === 'tools' || v.data.action === 'call') {
      if (role !== 'direct' || !link.production_allowed)
        throw new ConnectionError(403, 'Production is disabled for this chat.')
      data = await productionRequest(c, link, v.data)
    } else if (action === 'refresh' && link.mode === 'on-demand') {
      await liveRead(c, { action: 'status', character: link.character_id })
    } else if (v.data.action === 'refresh')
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
        agent_id: link.agent_id,
        mode: link.mode,
        sync_profile: link.sync_profile,
        ...(production
          ? { production_pair_id: link.production_pair_id, production_allowed: true }
          : {}),
      })
      .select('agent_id,recipient:liven_character_chats!inner(agent_id,chat)')
      .eq('recipient.agent_id', agent)
      .eq('recipient.chat', membership)
      .maybeSingle()
      .throwOnError()
    return oauthResponse(
      stillLinked?.recipient.length && (await agentsFor(owner, agent)).get(agent) === role
        ? { ...data, ...common }
        : { linked: false },
    )
  } catch (e) {
    return oauthResponse(
      { error: e instanceof ConnectionError ? e.message : 'Liven is unavailable.' },
      e instanceof ConnectionError ? e.status : 503,
    )
  }
}
