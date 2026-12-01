import 'server-only'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'

const stateSchema = z.array(
  z.object({
    type: z.string(),
    state_key: z.string(),
    content: z.record(z.string(), z.unknown()),
  }),
)
/** Metadata only: the service never requests room messages or encryption keys. */
export function controlRoomOwner(raw: unknown, target: string): string | null {
  const parsed = stateSchema.safeParse(raw)
  if (!parsed.success) return null
  const state = parsed.data
  const content = (type: string) =>
    state.find((e) => e.type === type && e.state_key === '')?.content
  const owner = content('au.heard.management')?.owner
  if (
    typeof owner !== 'string' ||
    owner === target ||
    content('au.heard.management')?.version !== 1 ||
    content('m.room.encryption')?.algorithm !== 'm.megolm.v1.aes-sha2' ||
    content('m.room.join_rules')?.join_rule !== 'invite' ||
    !['joined', 'invited'].includes(
      String(content('m.room.history_visibility')?.history_visibility),
    )
  )
    return null
  const members = state.filter(
    (e) => e.type === 'm.room.member' && ['join', 'invite'].includes(String(e.content.membership)),
  )
  return members.length === 2 &&
    members.every(
      (e) => [owner, target].includes(e.state_key) && e.content.membership === 'join',
    ) &&
    new Set(members.map((e) => e.state_key)).size === 2
    ? owner
    : null
}
export async function connectorBinding(target: string) {
  const { data, error } = await createAdminClient()
    .from('liven_connector_bindings')
    .select('target_user_id,owner_user_id,room_id')
    .eq('target_user_id', target)
    .gt('verified_until', new Date().toISOString())
    .maybeSingle()
  if (error) throw new Error('Could not check agent connection')
  return data
}

/** A social binding permits identity syncing only, never private-chat admission. */
export async function profileConnectorBinding(target: string) {
  const privateBinding = await connectorBinding(target)
  if (privateBinding) return privateBinding
  const { data, error } = await createAdminClient()
    .from('liven_social_bindings')
    .select('target_user_id,owner_user_id')
    .eq('target_user_id', target)
    .gt('verified_until', new Date().toISOString())
    .maybeSingle()
  if (error) throw new Error('Could not check social profile connection')
  return data
}
