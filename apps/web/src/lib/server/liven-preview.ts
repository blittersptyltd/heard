import 'server-only'
import { z } from 'zod'
import { tokenSchema } from './liven-profile-client'
import type { LivenLinkFlowDeps } from './liven-link-flow'

/** An opaque callback ID is never authority: authenticate the actor again before decrypting. */
export async function loadLivenPreview(deps: LivenLinkFlowDeps, actor: string, input: string) {
  const intentId = z.uuid().parse(input)
  const intent = await deps.store.candidate(actor, intentId)
  if (
    !intent?.secret_ciphertext ||
    intent.actor_user_id !== actor ||
    intent.status !== 'candidate' ||
    Date.parse(intent.expires_at) <= Date.now()
  )
    throw new Error('Pending profile not available')
  let candidate = z
    .strictObject({
      tokens: tokenSchema,
      targetUserId: z.string().min(1),
      autoApply: z.boolean().optional(),
      agentSetup: z.boolean().optional(),
      tokenExpiresAt: z.iso.datetime().optional(),
    })
    .parse(JSON.parse(deps.decrypt(intent.secret_ciphertext)))
  const kind = await deps.canControl(actor, candidate.targetUserId)
  const target = await deps.store.target(candidate.targetUserId)
  if (
    !kind ||
    kind !== candidate.tokens.link.target.kind ||
    target.id !== intent.target_id ||
    target.id !== candidate.tokens.link.target.accountId ||
    (target.version !== intent.expected_version && target.active_intent_id !== intent.id) ||
    candidate.tokens.link.descriptionAudience !== 'encrypted_profile'
  )
    throw new Error('Profile access changed; start linking again')
  if (candidate.tokenExpiresAt && Date.parse(candidate.tokenExpiresAt) <= Date.now() + 30000) {
    if (
      !(await deps.store.transition(intent.id, 'candidate', 'refreshing', intent.secret_ciphertext))
    )
      throw new Error('Profile is updating; try again')
    try {
      const tokens = await deps.client.refreshTokens(candidate.tokens)
      candidate = {
        ...candidate,
        tokens,
        tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      }
      if (
        !(await deps.store.transition(
          intent.id,
          'refreshing',
          'candidate',
          deps.encrypt(JSON.stringify(candidate)),
        ))
      )
        throw new Error('Could not save renewed connection')
    } catch {
      let revoked = false
      try {
        await deps.client.unlink(candidate.tokens.link.id)
        revoked = true
      } catch {
        // Keep encrypted credentials only for a later revocation attempt, never for refresh replay.
      }
      await deps.store.transition(
        intent.id,
        'refreshing',
        'failed',
        revoked ? null : deps.encrypt(JSON.stringify(candidate)),
      )
      throw new Error('Please reconnect Liven')
    }
  }
  const projection = await deps.client.readProjection(candidate.tokens)
  return {
    intentId,
    projection,
    targetUserId: candidate.targetUserId,
    tokens: candidate.tokens,
    linked: target.active_intent_id === intentId,
    agentSetup: candidate.agentSetup === true,
    autoApply: candidate.autoApply === true && target.active_intent_id !== intentId,
  }
}
