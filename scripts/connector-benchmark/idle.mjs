// Simulate five idle minutes with the same live subscription and polling schedule.
import { strict as assert } from 'node:assert'
import { HermesDesktopSync as Baseline } from './baseline.mjs'
import { HermesDesktopSync } from '../../packages/agent-sdk/dist/hermes-desktop-sync.js'

async function sample(Sync) {
  let reads = 0
  let now = 1700000000000
  let revision = 1
  const rows = Array.from({ length: 100 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    id: String(i),
    timestamp: now / 1000 - 100 + i,
    text: 'x'.repeat(224),
  }))
  const sent = []
  const sync = new Sync(
    new Map(),
    { sessionId: 'test' },
    {
      botSession: async () => 'test',
      botSessionState: async () => ({ id: 'test', revision: String(revision) }),
      recent: async () => {
        reads++
        return { session: 'test', rows }
      },
    },
    { authorised: async () => true, mirror: async (...args) => sent.push(args) },
    () => now,
  )
  for (let i = 0; i < 60; i++) {
    await sync.recentTick()
    now += 5000
  }
  const idle = reads
  now -= 1000
  revision++
  rows[99] = { ...rows[99], id: 'new', text: 'new reply' }
  await sync.recentTick()
  assert.equal(reads, idle + 1)
  assert.equal(sent.length, 2)
  return { idle, sent }
}
const old = await sample(Baseline)
const current = await sample(HermesDesktopSync)
assert.deepEqual(current.sent, old.sent)
assert.equal(old.idle, 60)
assert.equal(current.idle, 10)
console.log({ before: old.idle, after: current.idle, identicalSnapshots: true })
