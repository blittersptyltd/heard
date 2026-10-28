/* global process, URL, setTimeout, console */
// Test-only connector process: node connector-daemon.mjs <storage> <homeserver> <token> [startDelayMs]
// startDelayMs extends agent.start() to simulate a busy account's first sync and backfill.
import { fileURLToPath } from 'node:url'
const [, , storageDir, homeserverUrl, accessToken, delay = '0'] = process.argv
const dist = fileURLToPath(new URL('../../dist/', import.meta.url))
const { HeardAgent } = await import(`${dist}agent.js`)
const original = HeardAgent.prototype.start
HeardAgent.prototype.start = async function () {
  await original.call(this)
  await new Promise((resolve) => setTimeout(resolve, Number(delay)))
}
const { startConnector } = await import(`${dist}connector.js`)
const connector = await startConnector({
  homeserverUrl,
  accessToken,
  storageDir,
  logLevel: 'silent',
})
console.error('CONNECTOR READY')
process.once('SIGTERM', async () => {
  await connector.stop()
  process.exit(0)
})
