import 'server-only'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  createLivenAuthorizationProof,
  validateLivenCallback,
  type createLivenProfileClient,
} from './liven-profile-client'
import type { livenLinkStore } from './liven-link-store'

export const LIVEN_BROWSER_COOKIE = '__Host-heard-liven-link'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const secretSchema = z.strictObject({
  state: z.string(),
  verifier: z.string(),
  targetUserId: z.string(),
  kind: z.enum(['human', 'managed_agent']),
  autoApply: z.boolean().optional(),
  sourceProfileId: z.uuid().optional(),
  agentSetup: z.boolean().optional(),
  remoteIntentId: z.uuid().optional(),
})
export interface LivenLinkFlowDeps {
  store: ReturnType<typeof livenLinkStore>
  client: ReturnType<typeof createLivenProfileClient>
  issuer: string
  encrypt(value: string): string
  decrypt(value: string): string
  canControl(actor: string, target: string): Promise<'human' | 'managed_agent' | null>
}
export async function beginLivenLink(deps: LivenLinkFlowDeps, actor: string, input: unknown) {
  const request = z
    .strictObject({
      targetUserId: z.string().trim().min(1).max(255),
      mode: z.enum(['select', 'create']),
      targetName: z.string().trim().min(1).max(120).optional(),
      agentSetup: z.boolean().optional(),
      autoApply: z.boolean().optional(),
      sourceProfileId: z.uuid().optional(),
    })
    .parse(input)
  const kind = await deps.canControl(actor, request.targetUserId)
  if (!kind || (request.agentSetup && kind !== 'managed_agent'))
    throw new Error('Profile access denied')
  const target = await deps.store.target(request.targetUserId)
  const proof = createLivenAuthorizationProof()
  const browser = randomBytes(32).toString('base64url')
  const operationId = randomUUID()
  const remote = await deps.client.beginIntent({
    target: {
      accountId: target.id,
      kind,
      label: request.targetName ?? request.targetUserId.slice(0, 120),
    },
    expectedTargetVersion: target.version,
    mode: request.mode,
    ...(request.agentSetup ? { agentSetup: true } : {}),
    ...(request.sourceProfileId ? { sourceProfileId: request.sourceProfileId } : {}),
    descriptionAudience: 'encrypted_profile',
    state: proof.state,
    challenge: proof.challenge,
    operationId,
  })
  await deps.store.insert({
    id: operationId,
    actor_user_id: actor,
    target_id: target.id,
    expected_version: target.version,
    state_hash: hash(proof.state),
    browser_hash: hash(browser),
    secret_ciphertext: deps.encrypt(
      JSON.stringify({
        state: proof.state,
        verifier: proof.verifier,
        targetUserId: request.targetUserId,
        kind,
        autoApply: request.autoApply ?? false,
        ...(request.agentSetup ? { agentSetup: true, remoteIntentId: remote.intentId } : {}),
        sourceProfileId: request.sourceProfileId,
      }),
    ),
    status: 'pending',
    expires_at: new Date(
      Math.min(
        Date.parse(remote.journeyExpiresAt),
        Date.now() + (request.agentSetup ? 86400_000 : 10 * 60_000),
      ),
    ).toISOString(),
  })
  return {
    authorizationUrl: remote.authorizationUrl,
    browser,
    ...(remote.setupResource ? { setupResource: remote.setupResource } : {}),
  }
}

export async function finishLivenLink(
  deps: LivenLinkFlowDeps,
  query: URLSearchParams,
  browser: string | { owner: string; target: string; claimed: true },
) {
  const state = query.get('state')
  if (!state || !browser) throw new Error('Invalid profile link')
  const intent = await deps.store.find(hash(state))
  if (
    !intent ||
    intent.status !== (typeof browser === 'string' ? 'pending' : 'exchanging') ||
    (typeof browser === 'string'
      ? intent.browser_hash !== hash(browser)
      : intent.actor_user_id !== browser.owner) ||
    Date.parse(intent.expires_at) <= Date.now() ||
    !intent.secret_ciphertext
  )
    throw new Error('Invalid or expired profile link')
  const secret = secretSchema.parse(JSON.parse(deps.decrypt(intent.secret_ciphertext)))
  if (typeof browser !== 'string' && (!secret.agentSetup || secret.targetUserId !== browser.target))
    throw new Error('Invalid agent setup')
  const callback = validateLivenCallback(query, { state: secret.state, issuer: deps.issuer })
  const kind = await deps.canControl(intent.actor_user_id, secret.targetUserId)
  const target = await deps.store.target(secret.targetUserId)
  if (
    kind !== secret.kind ||
    target.id !== intent.target_id ||
    target.version !== intent.expected_version
  )
    throw new Error('Profile changed; start linking again')
  if (
    typeof browser === 'string' &&
    !(await deps.store.transition(intent.id, 'pending', 'exchanging', null))
  )
    throw new Error('Profile link already used')
  if ('error' in callback) {
    await deps.store.transition(intent.id, 'exchanging', 'cancelled', null)
    return { status: 'cancelled' as const, intentId: intent.id }
  }
  try {
    const tokens = await deps.client.exchangeCode(callback.code, secret.verifier, {
      target: { accountId: target.id, kind: secret.kind },
      descriptionAudience: 'encrypted_profile',
    })
    if (secret.sourceProfileId && tokens.link.profileId !== secret.sourceProfileId) {
      await deps.client.unlink(tokens.link.id)
      throw new Error('Source profile changed')
    }
    const saved = await deps.store.transition(
      intent.id,
      'exchanging',
      'candidate',
      deps.encrypt(
        JSON.stringify({
          tokens,
          targetUserId: secret.targetUserId,
          autoApply: secret.autoApply ?? false,
          ...(secret.agentSetup ? { agentSetup: true } : {}),
          tokenExpiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        }),
      ),
      tokens.link.grantExpiresAt,
    )
    if (!saved) {
      await deps.client.unlink(tokens.link.id)
      throw new Error('Profile link expired')
    }
    return { status: 'candidate' as const, intentId: intent.id }
  } catch {
    await deps.store.transition(intent.id, 'exchanging', 'failed', null)
    throw new Error('Could not complete profile linking. Please start again.')
  }
}

/** Polling is bound to the freshly verified connector owner and target. */
export async function finishPendingLivenAgentSetup(
  deps: LivenLinkFlowDeps,
  owner: string,
  target: string,
) {
  if ((await deps.canControl(owner, target)) !== 'managed_agent') throw new Error('Not manager')
  const pending = await deps.store.setupForTarget(owner, target, 'pending')
  if (!pending?.secret_ciphertext || pending.status !== 'pending') return
  const secret = secretSchema.parse(JSON.parse(deps.decrypt(pending.secret_ciphertext)))
  if (!secret.agentSetup || !secret.remoteIntentId || secret.targetUserId !== target) return
  // Claim before polling: concurrent connector requests must not rotate each other's code.
  if (
    !(await deps.store.transition(pending.id, 'pending', 'exchanging', pending.secret_ciphertext))
  )
    return
  let result
  try {
    result = await deps.client.finishAgentSetup(secret.remoteIntentId)
  } catch (error) {
    await deps.store.transition(pending.id, 'exchanging', 'pending', pending.secret_ciphertext)
    throw error
  }
  if (result.status !== 'ready') {
    await deps.store.transition(pending.id, 'exchanging', 'pending', pending.secret_ciphertext)
    return
  }
  await finishLivenLink(
    deps,
    new URLSearchParams({ code: result.code, state: result.state, iss: result.iss }),
    { owner, target, claimed: true },
  )
}
