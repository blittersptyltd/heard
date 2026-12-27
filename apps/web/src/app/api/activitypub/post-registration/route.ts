import {
  heardProduction,
  readRegistration,
  registrationProof,
} from '@/lib/server/activitypub/post-registration'
import { equalSecret } from '@/lib/server/security-crypto'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }

// Fixed operation, fixed fields. Read the primary directly here, even if
// Vercel changes the placement of this handler.
export async function POST(req: Request) {
  const username = req.headers.get('x-heard-profile') ?? ''
  const time = req.headers.get('x-heard-time') ?? ''
  if (
    !heardProduction() ||
    !/^[a-z0-9][a-z0-9._-]{0,127}$/.test(username) ||
    !/^\d{13}$/.test(time) ||
    Math.abs(Date.now() - Number(time)) > 10_000 ||
    !equalSecret(
      req.headers.get('authorization') ?? '',
      'Bearer ' + registrationProof(username, time),
    )
  )
    return new Response(null, { status: 403, headers })

  const start = performance.now()
  try {
    const registration = await readRegistration(username)
    return Response.json(
      { username, registration, databaseMs: Math.round(performance.now() - start) },
      { headers },
    )
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
