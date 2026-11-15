import 'server-only'
import { createHash } from 'node:crypto'
import { createAvatarCrop } from '@heard/core/avatar-crop'
import { loadLivenPreview } from './liven-preview'
import type { LivenLinkFlowDeps } from './liven-link-flow'
import type { createAdminClient } from './supabase-admin'

/** Same source revision produces the same job across workers and retries. */
export function livenSyncOperationId(intent: string, projection: string) {
  const bytes = createHash('sha256').update(`liven-sync:${intent}:${projection}`).digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x50
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
export async function queueLivenOngoingUpdate(
  deps: LivenLinkFlowDeps,
  db: ReturnType<typeof createAdminClient>,
  owner: string,
  target: string,
  readBaseline: () => Promise<{ displayname: string; avatar_url: string }>,
) {
  if ((await deps.canControl(owner, target)) !== 'managed_agent') throw new Error('Not manager')
  const candidate = await deps.store.setupForTarget(owner, target, 'candidate')
  let active = candidate
  let preview: Awaited<ReturnType<typeof loadLivenPreview>> | null = null
  if (candidate) {
    try {
      preview = await loadLivenPreview(deps, owner, candidate.id)
    } catch {
      /* A cancelled replacement must not block an existing valid link. */
    }
  }
  if (!preview?.agentSetup || !preview.autoApply) {
    active = await deps.store.active(owner, target)
    if (!active) return null
    preview = await loadLivenPreview(deps, owner, active.id)
  }
  if (!active || !preview) return null
  if (
    (!preview.linked && !(preview.agentSetup && preview.autoApply)) ||
    preview.targetUserId !== target ||
    !preview.tokens.link.ongoingUpdates
  )
    return null
  const operationId = livenSyncOperationId(active.id, preview.projection.projectionId)
  const { data: existing, error: readError } = await db
    .from('liven_agent_profile_jobs')
    .select('id,status,lease_until')
    .eq('id', operationId)
    .maybeSingle()
  if (readError) throw readError
  if (existing) {
    if (
      existing.status === 'failed' &&
      (!existing.lease_until || Date.parse(existing.lease_until) < Date.now())
    ) {
      const { error } = await db
        .from('liven_agent_profile_jobs')
        .update({ status: 'queued', lease_id: null, lease_until: null })
        .eq('id', operationId)
        .eq('status', 'failed')
      if (error) throw error
    }
    return null
  }
  const source = preview.projection.featuredImage
  const request = {
    intentId: active.id,
    operationId,
    projectionId: preview.projection.projectionId,
    contentHash: preview.projection.contentHash,
    crop: source ? createAvatarCrop(source.width, source.height) : null,
    baseline: await readBaseline(),
  }
  const job = {
    id: operationId,
    actor_user_id: owner,
    target_user_id: target,
    intent_id: active.id,
    request_hash: createHash('sha256').update(JSON.stringify(request)).digest('hex'),
    request_ciphertext: deps.encrypt(JSON.stringify({ request, source })),
  }
  const { error } = await db
    .from('liven_agent_profile_jobs')
    .upsert(job, { onConflict: 'id', ignoreDuplicates: true })
  if (error) throw error
  return operationId
}

/** Only invitations required by this manager's consented profile jobs are eligible. */
export async function livenManagerJoinTargets(
  deps: LivenLinkFlowDeps,
  db: ReturnType<typeof createAdminClient>,
  owner: string,
) {
  const { data, error } = await db
    .from('liven_agent_profile_jobs')
    .select('target_user_id,intent_id')
    .eq('actor_user_id', owner)
    .in('status', ['queued', 'processing', 'failed'])
    .limit(50)
  if (error) throw error
  const targets = new Set<string>()
  for (const job of data ?? []) {
    if (targets.has(job.target_user_id)) continue
    try {
      if ((await deps.canControl(owner, job.target_user_id)) !== 'managed_agent') continue
      const preview = await loadLivenPreview(deps, owner, job.intent_id)
      if (preview.targetUserId === job.target_user_id) targets.add(job.target_user_id)
    } catch {
      /* Revoked or expired connections cannot request membership. */
    }
  }
  return [...targets]
}
