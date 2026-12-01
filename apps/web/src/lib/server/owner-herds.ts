import 'server-only'
import {
  herdContentProblem,
  herdProfileSchema,
  DEFAULT_HERD_PROFILE,
  type HerdPostDraft,
} from '@heard/core/herd-content'
import { matrix, type PublishDeps } from './post-as-owner'

export type HerdReason =
  'herd_unavailable' | 'encrypted_herd' | 'herd_rules' | 'rules_not_accepted' | 'cannot_post'
export async function checkOwnerHerd(
  deps: PublishDeps,
  token: string,
  owner: string,
  roomId: string,
  draft?: HerdPostDraft,
  source: 'delegate' | 'public-client' = 'delegate',
) {
  const result: { roomId: string; name: string; reason: HerdReason | null } = {
    roomId,
    name: roomId,
    reason: 'herd_unavailable',
  }
  const res = await matrix(
    deps,
    token,
    `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`,
  )
  if (!res?.ok) return result
  const events: unknown = await res.json().catch(() => null)
  if (!Array.isArray(events)) return result
  const state = (type: string, key = '') =>
    events.find((e) => e?.type === type && e.state_key === key)?.content
  const group = state('au.heard.group')
  if (
    group?.kind !== 'shared' ||
    group.archived === true ||
    state('m.room.create')?.['au.heard.chat'] === true ||
    state('m.room.member', owner)?.membership !== 'join'
  )
    return result
  result.name = typeof state('m.room.name')?.name === 'string' ? state('m.room.name').name : roomId
  if (events.some((e) => e?.type === 'm.room.encryption'))
    return { ...result, reason: 'encrypted_herd' as const }
  if (
    source === 'public-client' &&
    state('m.room.history_visibility')?.history_visibility !== 'world_readable'
  )
    return result
  const power = state('m.room.power_levels')
  if (
    !power ||
    (power.users?.[owner] ?? power.users_default ?? 0) <
      (power.events?.['au.heard.post'] ?? power.events_default ?? 0)
  )
    return { ...result, reason: 'cannot_post' as const }
  const rawProfile = state('au.heard.group.profile')
  const profile =
    rawProfile === undefined ? DEFAULT_HERD_PROFILE : herdProfileSchema.safeParse(rawProfile).data
  // Delegation must not bypass a herd's no-AI-posting rule by using a human sender.
  const agentAuthored = source === 'delegate' || /^@(ai|agent)\./.test(owner)
  if (
    !profile ||
    (agentAuthored && !profile.aiPosts) ||
    (draft && herdContentProblem(profile, draft))
  )
    return { ...result, reason: 'herd_rules' as const }
  if (!deps.rulesAccepted || !(await deps.rulesAccepted(roomId, owner)))
    return { ...result, reason: 'rules_not_accepted' as const }
  return { ...result, reason: null }
}
