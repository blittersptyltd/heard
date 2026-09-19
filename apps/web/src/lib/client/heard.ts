import { HeardClient } from '@heard/core'

export const HOMESERVER_URL = process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? 'http://localhost:6167'

let client: HeardClient | null = null

/** One HeardClient per tab. Crypto state is in IndexedDB, so never create a second one. */
export function getHeardClient(): HeardClient {
  if (!client)
    client = new HeardClient({ homeserverUrl: HOMESERVER_URL, deviceDisplayName: 'heard web' })
  return client
}
