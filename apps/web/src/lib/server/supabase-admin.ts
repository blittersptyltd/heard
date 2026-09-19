import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { serverEnv } from './env'

let cached: SupabaseClient | null = null

/**
 * Service-role client. Bypasses RLS, so only call it after the caller is
 * authenticated and authorised, and keep every use in this folder.
 */
export function createAdminClient(): SupabaseClient {
  if (cached) return cached
  const env = serverEnv()
  cached = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return cached
}
