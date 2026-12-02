import { setTimeout as sleep } from 'node:timers/promises'

async function run(path) {
  try {
    const response = await fetch('http://web:3000' + path, {
      headers: { Authorization: 'Bearer ' + process.env.CRON_SECRET },
      signal: AbortSignal.timeout(120000),
    })
    await response.body?.cancel()
    if (!response.ok) console.error(path, response.status)
  } catch (error) {
    console.error(path, error.message)
  }
}
while (true) {
  const started = Date.now()
  await Promise.all([
    run('/api/activitypub/deliver'),
    run('/api/agents/events/retry'),
    run('/api/auth/openid/cleanup'),
  ])
  await sleep(Math.max(1000, started + 60000 - Date.now()))
}
