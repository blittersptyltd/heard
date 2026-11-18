import 'server-only'
import { createAdminClient } from './supabase-admin'
import { isPrivateAgentAccount } from '@/lib/agent-role'

/** Connection expiry is liveness, not consent to become a public social identity. */
export async function privateAgentDirectoryGuard() {
  const db = createAdminClient()
  const bound = new Set<string>()
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db
      .from('liven_connector_bindings')
      .select('target_user_id')
      .order('target_user_id')
      .range(offset, offset + pageSize - 1)
    if (error) throw new Error('Could not verify private agent identities')
    for (const row of data ?? []) bound.add(String(row.target_user_id))
    if ((data?.length ?? 0) < pageSize) break
  }
  return (userId: string) => isPrivateAgentAccount(userId, bound)
}
