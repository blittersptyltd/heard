/**
 * Idempotently registers the local test users on the dev homeserver.
 * The first registered account becomes the homeserver admin, so `admin` goes first.
 *
 * Usage: node scripts/seed.ts   (Node 22.18+ strips types natively)
 * Env:   HEARD_HOMESERVER_URL (default http://localhost:6167)
 *        HEARD_REGISTRATION_TOKEN (default heard-local-dev)
 *        HEARD_SEED_PASSWORD (default heard-local-pass)
 */
const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const REGISTRATION_TOKEN = process.env['HEARD_REGISTRATION_TOKEN'] ?? 'heard-local-dev'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'
const USERS = ['admin', 'alice', 'bob', 'agent-1'] as const

interface UiaResponse {
  session?: string
  errcode?: string
  error?: string
  user_id?: string
}

async function register(username: string): Promise<'created' | 'exists'> {
  const url = `${HOMESERVER_URL}/_matrix/client/v3/register`
  const body = { username, password: PASSWORD, inhibit_login: true }

  const first = await fetch(url, { method: 'POST', body: JSON.stringify(body) })
  const firstJson = (await first.json()) as UiaResponse
  if (firstJson.errcode === 'M_USER_IN_USE') return 'exists'
  if (first.status !== 401 || !firstJson.session) {
    throw new Error(
      `unexpected first response for ${username}: ${first.status} ${JSON.stringify(firstJson)}`,
    )
  }

  const second = await fetch(url, {
    method: 'POST',
    body: JSON.stringify({
      ...body,
      auth: {
        type: 'm.login.registration_token',
        token: REGISTRATION_TOKEN,
        session: firstJson.session,
      },
    }),
  })
  const secondJson = (await second.json()) as UiaResponse
  if (secondJson.errcode === 'M_USER_IN_USE') return 'exists'
  if (!second.ok || !secondJson.user_id) {
    throw new Error(
      `registration failed for ${username}: ${second.status} ${JSON.stringify(secondJson)}`,
    )
  }
  return 'created'
}

async function main(): Promise<void> {
  try {
    const versions = await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)
    if (!versions.ok) throw new Error(`status ${versions.status}`)
  } catch (error) {
    console.error(
      `homeserver not reachable at ${HOMESERVER_URL}: ${error instanceof Error ? error.message : error}. Run pnpm homeserver:up first.`,
    )
    process.exitCode = 1
    return
  }

  for (const username of USERS) {
    try {
      const result = await register(username)
      console.log(`${result === 'created' ? 'created' : 'exists '} @${username}:localhost`)
    } catch (error) {
      console.error(`seed failed for ${username}:`, error instanceof Error ? error.message : error)
      process.exitCode = 1
      return
    }
  }
}

await main()
