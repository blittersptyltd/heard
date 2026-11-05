import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { avatarCropSchema } from '@heard/core/avatar-crop'
import { loadLivenPreview } from './liven-preview'
import { prepareLivenAvatar } from './liven-avatar'
import type { LivenLinkFlowDeps } from './liven-link-flow'
export const applyInputSchema = z.strictObject({
  intentId: z.uuid(),
  operationId: z.uuid(),
  projectionId: z.string().min(1),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  crop: avatarCropSchema.nullable(),
})

/** Prepare all media before claiming an operation; consume authorization last, before client writes. */
export async function prepareLivenApply(
  deps: LivenLinkFlowDeps,
  actor: string,
  input: unknown,
  connectorTarget?: string,
) {
  const request = applyInputSchema.parse(input)
  const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  const previous = await deps.store.operation(actor, request.operationId)
  if (previous && (previous.request_hash !== digest || previous.intent_id !== request.intentId))
    throw new Error('Operation changed')
  if (previous?.status === 'complete') return { status: 'complete' as const }
  const preview = await loadLivenPreview(deps, actor, request.intentId)
  if (preview.targetUserId !== actor && preview.targetUserId !== connectorTarget)
    throw new Error('Managed-agent profile application is not available yet')
  if (
    preview.projection.projectionId !== request.projectionId ||
    preview.projection.contentHash !== request.contentHash
  )
    throw new Error('Profile changed; review it again')
  const source = preview.projection.featuredImage
  if (!!source !== !!request.crop) throw new Error('Review the avatar before applying')
  let avatar: { base64: string; mimeType: 'image/png' } | null = null
  if (source && request.crop) {
    const bytes = await deps.client.readImage(preview.tokens, preview.projection)
    const prepared = await prepareLivenAvatar(bytes, source, request.crop)
    avatar = { base64: prepared.bytes.toString('base64'), mimeType: prepared.mimeType }
  }
  const target = await deps.store.target(preview.targetUserId)
  const operation = await deps.store.claimOperation(
    actor,
    request.intentId,
    request.operationId,
    digest,
  )
  if (operation.status === 'complete') return { status: 'complete' as const }
  try {
    // A retry obtains fresh authorization; never reuse an expired reservation.
    const receipt = await deps.client.authorizeApply(preview.tokens, {
      operationId: randomUUID(),
      projectionId: request.projectionId,
      contentHash: request.contentHash,
      revision: preview.projection.revision,
      expectedTargetVersion: target.version,
    })
    return {
      status: 'authorized' as const,
      operationId: request.operationId,
      attemptId: operation.attemptId,
      expiresAt: receipt.expiresAt,
      projection: preview.projection,
      avatar,
    }
  } catch {
    await deps.store.finishOperation(actor, request.operationId, false, operation.attemptId)
    throw new Error('Profile update could not be authorized. No new profile changes were started.')
  }
}
