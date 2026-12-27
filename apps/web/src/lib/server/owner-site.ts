import 'server-only'
import { createAdminClient } from './supabase-admin'

export type OwnerSite = {
  country?: string
  name: string
  description: string
  logo: string
  requests: boolean
}

export async function ownerSite(): Promise<OwnerSite | null> {
  if (process.env.OPERATOR_ACCESS_MODE !== 'local-owner') return null
  const { data, error } = await createAdminClient().rpc('heard_site')
  if (error) throw Error('Server settings unavailable')
  return data
}
