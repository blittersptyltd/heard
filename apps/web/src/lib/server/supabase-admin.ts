import 'server-only'
import { PostgrestClient } from '@supabase/postgrest-js'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { serverEnv } from './env'

type Database = Pick<SupabaseClient, 'from' | 'rpc'>
let cached: Database | null = null

/**
 * Service-role client. Bypasses RLS, so only call it after the caller is
 * authenticated and authorised, and keep every use in this folder.
 */
export function createAdminClient(): Database {
  if (cached) return cached
  const env = serverEnv()
  if (env.HEARD_POSTGREST_TOKEN) {
    cached = new PostgrestClient('http://rest:3000', {
      headers: { Authorization: 'Bearer ' + env.HEARD_POSTGREST_TOKEN },
    })
    return cached
  }
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)
    throw Error('Missing database configuration')
  cached = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return cached
}
