import 'server-only'
import { matrixPrivilegedFetch } from './matrix-fetch'
import { checkPublication } from './automation'
import { serverEnv } from './env'
import { realAgentDeps } from './agent-deps'
import { createAdminClient } from './supabase-admin'
import type { ImageAccessDeps } from './owner-access'
import { hermesArtwork } from './hermes-image-grants'
export function ownerAccessDeps(): ImageAccessDeps {
  const agents = realAgentDeps()
  const db = createAdminClient()
  return {
    checkPublication,
    homeserverUrl: serverEnv().HOMESERVER_URL,
    fetch: matrixPrivilegedFetch,
    get: agents.get,
    hermesArtwork,
    decrypt: agents.decrypt,
    async rulesAccepted(roomId, ownerId) {
      const { data: rules, error } = await db
        .from('group_rules')
        .select('rules,version,owner_user_id')
        .eq('room_id', roomId)
        .maybeSingle()
      if (error) throw new Error('herd_rules_unavailable')
      if (!rules?.rules || rules.owner_user_id === ownerId) return true
      const { data: acceptance, error: acceptanceError } = await db
        .from('group_rule_acceptances')
        .select('version')
        .eq('room_id', roomId)
        .eq('user_id', ownerId)
        .eq('version', rules.version)
        .maybeSingle()
      if (acceptanceError) throw new Error('herd_rules_unavailable')
      return Boolean(acceptance)
    },
  }
}
