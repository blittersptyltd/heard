// Run on the enrolled Grok Bot host with HEARD_AGENT_STORAGE set for this persona.
// Configure via JSON on private stdin. Never log response bodies or exception messages.
import { readFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const dir = process.env.HEARD_AGENT_STORAGE
const read = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'))
const endpoint = 'https://heardme.app/api/agents/grokbot-wake'
async function main() {
  const [action, wakeId] = process.argv.slice(2)
  if (!dir || !isAbsolute(dir) || !['status', 'configure', 'sync', 'disable'].includes(action))
    throw Error()
  if (wakeId && (action !== 'sync' || !/^[a-f0-9-]{36}$/.test(wakeId))) throw Error()
  const { accessToken, homeserverUrl } = await read('persona.json')
  if (!accessToken || new URL(homeserverUrl).origin !== 'https://matrix.heardme.app') throw Error()
  const report = async (body) => {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const { state } = await res.json()
    if (!/^[a-z_]{1,30}$/.test(state)) throw Error()
    if (!res.ok && state !== 'stale') {
      console.error('Heard resume', res.status, state)
      process.exitCode = 1
      return
    }
    return state
  }
  if (action === 'configure') {
    if (process.stdin.isTTY) throw Error()
    let input = ''
    for await (const part of process.stdin) {
      input += part
      if (input.length > 12000) throw Error()
    }
    const config = JSON.parse(input)
    const normal = await read('grokbot.json')
    const url = new URL(config.webhookUrl)
    const existing = new URL(normal.webhookUrl)
    if (
      url.origin !== existing.origin ||
      url.pathname === existing.pathname ||
      normal.senderKey === config.senderKey
    ) {
      console.error('Use a separate resume routine and key on the existing Grok host.')
      process.exitCode = 1
      return
    }
    const state = await report({ action, config })
    if (state) console.log(state)
    return
  }
  if (action !== 'sync') {
    const state = await report({ action })
    if (state) console.log(state)
    return
  }
  // Read the current connector's health locally. A stale pre-hibernation
  // timestamp cannot confirm a wake. No polling service is needed on the VM.
  const start = Date.now()
  while (Date.now() - start < 45000) {
    const { url, token } = await read('connector.json')
    const local = new URL('/health', url)
    if (local.protocol !== 'http:' || local.hostname !== '127.0.0.1' || !token) throw Error()
    const status = await fetch(local, {
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
    })
    if (!status.ok) throw Error()
    const health = await status.json()
    if (
      health.connectorReady &&
      health.syncHealthy &&
      health.runnerReady &&
      health.lastSyncedAt >= start - (wakeId ? 0 : 60000)
    ) {
      const state = await report({ action, wakeId, lastSyncedAt: health.lastSyncedAt })
      if (!state) return
      if (state === 'recorded') {
        console.log(state)
        return
      }
    }
    await sleep(2000)
  }
  console.error('No fresh sync confirmed')
  process.exitCode = 1
}
main().catch(() => {
  console.error('Check persona storage, connector and private resume configuration.')
  process.exitCode = 1
})
