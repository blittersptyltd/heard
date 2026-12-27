import 'server-only'
import { z } from 'zod'
import { serverEnv } from '../env'
import { securityHash } from '../security-crypto'
import { createAdminClient } from '../supabase-admin'

const registration = z.strictObject({
  username: z.string(),
  kind: z.enum(['Person', 'Service', 'Group']),
  room_id: z.string().startsWith('!'),
  enabled: z.boolean(),
})
const receipt = z.strictObject({
  username: z.string(),
  registration: registration.nullable(),
  databaseMs: z.number().nonnegative(),
})

export const heardProduction = () =>
  process.env.VERCEL_ENV === 'production' && process.env.NEXT_PUBLIC_SERVER_NAME === 'heardme.app'

// A separate purpose for this read only. Never send the signing key, a
// Supabase credential or any header from the public request to the other region.
export function registrationProof(username: string, time: string) {
  return securityHash(
    serverEnv().APP_ENCRYPTION_KEY,
    'heard.post-registration.v1',
    time + '\n' + username,
  )
}

async function queryRegistration(username: string) {
  const { data, error } = await createAdminClient()
    .from('activitypub_pilot')
    .select('username,kind,room_id,enabled')
    .eq('username', username)
    .abortSignal(AbortSignal.timeout(1500))
    .retry(false)
    .maybeSingle()
  if (error) throw error
  if (data === null) return null
  const row = registration.parse(data)
  if (row.username !== username) throw Error('Unexpected post registration')
  return row
}

// Only share work while it is running. An enabled flag must never survive
// into a subsequent request. Sydney and Singapore have separate processes.
type Lookup = Promise<z.infer<typeof registration> | null>
function sharePending(load: (name: string) => Lookup) {
  const pending = new Map<string, Lookup>()
  return (name: string): Lookup => {
    const existing = pending.get(name)
    if (existing) return existing
    const task = load(name).finally(() => pending.delete(name))
    pending.set(name, task)
    return task
  }
}

export const readRegistration = sharePending(queryRegistration)
let directUntil = 0

export const postRegistration = sharePending(async (username) => {
  if (!heardProduction() || process.env.VERCEL_REGION !== 'sin1' || Date.now() < directUntil)
    return readRegistration(username)
  const start = performance.now()
  const time = String(Date.now())
  try {
    const response = await fetch('https://heardme.app/api/activitypub/post-registration', {
      method: 'POST',
      headers: {
        'x-heard-profile': username,
        'x-heard-time': time,
        authorization: 'Bearer ' + registrationProof(username, time),
      },
      cache: 'no-store',
      redirect: 'error',
      // A cold regional function can take longer than 600 ms to return
      // even when Postgres has already completed its read.
      signal: AbortSignal.timeout(2000),
    })
    if (response.status !== 200) {
      void response.body?.cancel().catch(() => {})
      // These routing/auth failures happen before any database work.
      if ([403, 404, 405].includes(response.status)) {
        directUntil = Date.now() + 15_000
        console.warn('Registration endpoint unavailable before read')
        return readRegistration(username)
      }
      throw Error('Registration service unavailable')
    }
    const result = receipt.parse(await response.json())
    if (
      result.username !== username ||
      (result.registration && result.registration.username !== username)
    )
      throw Error('Unexpected registration receipt')
    const totalMs = Math.round(performance.now() - start)
    if (totalMs >= 250)
      console.info('Regional post registration', { totalMs, databaseMs: result.databaseMs })
    return result.registration
  } catch {
    // A lost response, a timeout or a bad receipt cannot tell us whether
    // the read already ran. Recover on the next request, never replay this one.
    directUntil = Date.now() + 15_000
    console.warn('Regional post registration interrupted', {
      elapsedMs: Math.round(performance.now() - start),
    })
    throw Error('Registration temporarily unavailable')
  }
})
