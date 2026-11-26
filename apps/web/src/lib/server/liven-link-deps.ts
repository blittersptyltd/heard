import 'server-only'
import { serverEnv } from './env'
import { profileConnectorBinding } from './liven-connector'
import { realAgentDeps } from './agent-deps'
import { encryptSecret, decryptSecret } from './secrets'
import { createLivenProfileClient } from './liven-profile-client'
import { livenLinkStore } from './liven-link-store'
import type { LivenLinkFlowDeps } from './liven-link-flow'

export function realLivenLinkDeps(): LivenLinkFlowDeps | null {
  const env = serverEnv()
  if (env.LIVEN_PROFILE_LINK_ENABLED !== 'true') return null
  if (
    !env.LIVEN_PROFILE_ISSUER ||
    !env.LIVEN_PROFILE_CALLBACK ||
    !env.LIVEN_PROFILE_CLIENT_ID ||
    !env.LIVEN_PROFILE_CLIENT_SECRET
  )
    throw new Error('Liven profile configuration missing')
  return {
    issuer: env.LIVEN_PROFILE_ISSUER,
    client: createLivenProfileClient({
      issuer: env.LIVEN_PROFILE_ISSUER,
      callback: env.LIVEN_PROFILE_CALLBACK,
      clientId: env.LIVEN_PROFILE_CLIENT_ID,
      clientSecret: env.LIVEN_PROFILE_CLIENT_SECRET,
    }),
    store: livenLinkStore(),
    encrypt: encryptSecret,
    decrypt: decryptSecret,
    async canControl(actor, target) {
      const agent = await realAgentDeps().get(target)
      if (agent) return agent.owner_user_id === actor && !agent.revoked_at ? 'managed_agent' : null
      const binding = await profileConnectorBinding(target)
      if (binding) return binding.owner_user_id === actor ? 'managed_agent' : null
      return actor === target && !target.startsWith('@ai.') ? 'human' : null
    },
  }
}
