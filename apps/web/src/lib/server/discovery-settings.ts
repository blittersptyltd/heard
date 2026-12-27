import 'server-only'
import { z } from 'zod'
import { createAdminClient } from './supabase-admin'
import { domain } from './activitypub/protocol'

const peer = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.hostname())
  .refine((h) => h !== domain && h.includes('.') && /[a-z]$/.test(h))
export const discoverySettingsSchema = z
  .object({
    discoverable: z.boolean(),
    peers: z
      .array(peer)
      .max(4)
      .transform((list) => Array.from(new Set(list))),
  })
  .strict()

export async function discoverySettings() {
  const { data, error } = await createAdminClient()
    .from('heard_discovery')
    .select('discoverable,peers')
    .maybeSingle()
  if (error) throw Error('Server discovery settings unavailable')
  return discoverySettingsSchema.parse(data ?? { discoverable: false, peers: [] })
}

export async function saveDiscoverySettings(actor: string, input: unknown) {
  const settings = discoverySettingsSchema.safeParse(input)
  if (!settings.success) return false
  const { error } = await createAdminClient().rpc('save_heard_discovery', {
    p_actor: actor,
    p_discoverable: settings.data.discoverable,
    p_peers: settings.data.peers,
  })
  if (error) throw Error('Could not save discovery settings')
  return true
}
