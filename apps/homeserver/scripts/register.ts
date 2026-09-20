/**
 * Registers one account on a homeserver with the registration token. For the hosted
 * server's first accounts (`admin`, then `service`); the local seed script covers dev.
 *
 * Usage: HEARD_HOMESERVER_URL=https://... HEARD_REGISTRATION_TOKEN=... HEARD_PASSWORD=... \
 *        node scripts/register.ts <username>
 */
const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL']
const REGISTRATION_TOKEN = process.env['HEARD_REGISTRATION_TOKEN']
const PASSWORD = process.env['HEARD_PASSWORD']
const username = process.argv[2]

interface UiaResponse {
  session?: string
  errcode?: string
  error?: string
  user_id?: string
}

async function main(): Promise<void> {
  if (!HOMESERVER_URL || !REGISTRATION_TOKEN || !PASSWORD || !username) {
    console.error(
      'usage: HEARD_HOMESERVER_URL, HEARD_REGISTRATION_TOKEN and HEARD_PASSWORD in env; username as the argument',
    )
    process.exit(2)
  }
  const url = `${HOMESERVER_URL}/_matrix/client/v3/register`
  const body = { username, password: PASSWORD, inhibit_login: true }
  const first = await fetch(url, { method: 'POST', body: JSON.stringify(body) })
  const firstJson = (await first.json()) as UiaResponse
  if (firstJson.errcode === 'M_USER_IN_USE') {
    console.log(`${username}: already exists`)
    return
  }
  if (first.status !== 401 || !firstJson.session) {
    throw new Error(`unexpected first response: ${first.status} ${firstJson.errcode ?? ''}`)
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
  if (!second.ok || !secondJson.user_id) {
    throw new Error(`registration failed: ${second.status} ${secondJson.errcode ?? ''}`)
  }
  console.log(`${username}: created ${secondJson.user_id}`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
