import 'server-only'
import { z } from 'zod'
import { tokenSchema } from './liven-profile-client'
import type { LivenLinkFlowDeps } from './liven-link-flow'
export async function unlinkLivenProfile(deps: LivenLinkFlowDeps, actor: string, input: string) {
  const id = z.uuid().parse(input)
  const intent = await deps.store.owned(actor, id)
  if (!intent || intent.actor_user_id !== actor) throw new Error('Link unavailable')
  if (intent.status === 'cancelled' && !intent.secret_ciphertext) return
  if (!['candidate', 'cancelled', 'failed'].includes(intent.status) || !intent.secret_ciphertext)
    throw new Error('Link unavailable')
  const candidate = z
    .object({ tokens: tokenSchema, targetUserId: z.string() })
    .parse(JSON.parse(deps.decrypt(intent.secret_ciphertext)))
  if (!(await deps.canControl(actor, candidate.targetUserId)))
    throw new Error('Profile access denied')
  // Stop further Apply attempts before revoking remote access. Retain encrypted credentials on failure for retry.
  await deps.store.cancel(actor, id)
  await deps.client.unlink(candidate.tokens.link.id)
  await deps.store.clearSecret(actor, id)
}
