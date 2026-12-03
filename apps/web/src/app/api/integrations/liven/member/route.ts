import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { oauthMember, issuerEnabled, oauthResponse, boundedText } from '@/lib/server/profile-oauth'
import {
  agentsFor,
  characterLinks,
  permittedChat,
  connection,
  ConnectionError,
  disconnect,
  finish,
  hasProduction,
  liveRead,
  start,
  summary,
} from '@/lib/server/liven-account'
import { createAdminClient } from '@/lib/server/supabase-admin'
const opaque = z.string().regex(/^[\w-]{43}$/)
const target = {
  id: z.uuid(),
  character: z.string().min(1).max(128),
  agent: z.string().startsWith('@ai.').max(255),
}
const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('connect') }),
  z.strictObject({ action: z.literal('upgrade'), id: z.uuid() }),
  z.strictObject({ action: z.literal('production'), ...target, allowed: z.boolean() }),
  z.strictObject({ action: z.literal('disconnect'), id: z.uuid() }),
  z.strictObject({ action: z.literal('finish'), state: opaque, code: opaque }),
  z.strictObject({ action: z.literal('unpair'), ...target }),
  z.strictObject({
    action: z.enum(['pair', 'share']),
    ...target,
    companion: target.agent.optional(),
  }),
  z.strictObject({
    action: z.literal('settings'),
    ...target,
    mode: z.enum(['compact', 'on-demand']),
    syncProfile: z.boolean(),
  }),
])
async function handle(req: NextRequest) {
  if (!issuerEnabled(req))
    return oauthResponse({ error: 'Liven is unavailable on this server.' }, 404)
  const owner = await oauthMember(req)
  if (!owner) return oauthResponse({ error: 'Sign in to Heard to manage integrations.' }, 401)
  if (req.method === 'GET') return oauthResponse(await summary(owner))
  if (
    req.headers.get('origin') !== req.nextUrl.origin ||
    !req.headers.get('content-type')?.startsWith('application/json')
  )
    return oauthResponse({ error: 'Invalid request.' }, 400)
  const body = action.safeParse(JSON.parse((await boundedText(req, 4096)) || 'null'))
  if (!body.success) return oauthResponse({ error: 'Invalid request.' }, 400)
  const v = body.data
  if (v.action === 'connect') return oauthResponse(await start(owner))
  if (v.action === 'upgrade') return oauthResponse(await start(owner, v.id))
  if (v.action === 'finish') return oauthResponse(await finish(owner, v.state, v.code))
  if (v.action === 'disconnect') return oauthResponse(await disconnect(owner, v.id))
  if (!('agent' in v)) throw new Error('Invalid action')
  const c = await connection(owner)
  if (!c || c.id !== v.id)
    throw new ConnectionError(409, 'Connection changed. Reload integrations.')
  const rows = createAdminClient().from('liven_character_agents'),
    match = { connection_id: c.id, character_id: v.character, agent_id: v.agent }
  if (v.action === 'unpair') await rows.delete().match(match).throwOnError()
  else if (v.action === 'production') {
    if (v.allowed) {
      const { data: chats } = await createAdminClient()
        .from('liven_character_chats')
        .select('agent_id,chat')
        .match({ connection_id: c.id, character_id: v.character })
        .throwOnError()
      const roles = await agentsFor(owner)
      if (
        !hasProduction(c.credentials) ||
        !chats?.some((row) => permittedChat(chats, row.agent_id, roles) === 'direct')
      )
        throw new ConnectionError(403, 'Approve production access and connect Direct Chat first.')
    }
    await rows
      .update({ production_allowed: v.allowed })
      .match(match)
      .select('agent_id')
      .single()
      .throwOnError()
  } else {
    const dir = await liveRead(c, { action: 'list' })
    const roles = await agentsFor(owner)
    if (!roles.has(v.agent) || !dir.characters.some((x: { id: string }) => x.id === v.character))
      throw new ConnectionError(
        403,
        'The agent must be online and the character must be authorized.',
      )
    if (v.action === 'pair' || v.action === 'share') {
      const chat = v.companion ? roles.get(v.companion) : null
      if ((v.action === 'share' || v.companion) && (!chat || chat === roles.get(v.agent)))
        throw new ConnectionError(409, 'Bring both Direct and Social Chat online to share context.')
      const { error } = await createAdminClient().rpc('link_liven_chats', {
        p_connection: c.id,
        p_character: v.character,
        p_original: v.agent,
        p_companion: v.companion ?? null,
        p_chat: chat,
        p_existing: v.action === 'share',
      })
      if (error) throw new ConnectionError(409, 'This character or agent is already paired.')
    } else if (v.action === 'settings') {
      if (v.syncProfile) {
        const { data: chats } = await createAdminClient()
          .from('liven_character_chats')
          .select('agent_id,chat')
          .match({ connection_id: c.id, character_id: v.character })
          .throwOnError()
        if (!chats?.some((row) => permittedChat(chats, row.agent_id, roles) === 'social'))
          throw new ConnectionError(400, 'Bring Social Chat online to sync its public profile.')
      }
      await rows
        .update({ mode: v.mode, sync_profile: v.syncProfile })
        .match(match)
        .select('agent_id')
        .single()
        .throwOnError()
    }
  }
  return oauthResponse({ id: c.id, ok: true, links: await characterLinks(c.id) })
}
export async function GET(req: NextRequest) {
  try {
    return await handle(req)
  } catch (e) {
    return oauthResponse(
      { error: e instanceof ConnectionError ? e.message : 'Could not load Liven. Try again.' },
      e instanceof ConnectionError ? e.status : 503,
    )
  }
}
export const POST = GET
