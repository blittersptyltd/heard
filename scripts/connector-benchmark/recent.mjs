// Isolate the CPU cost of assembling the 100-row Direct Chat snapshot.
// No Hermes calls, local databases, or Matrix network traffic.
import { strict as assert } from 'node:assert'
import { HermesDesktopSync as baseline } from './baseline.mjs'
import { HermesDesktopSync } from '../../packages/agent-sdk/dist/hermes-desktop-sync.js'
const versions = [{ HermesDesktopSync: baseline }, { HermesDesktopSync }]
const now = 1700000000000
function setup({ HermesDesktopSync }, rows) {
  const store = new Map()
  const sent = []
  const sync = new HermesDesktopSync(
    store,
    { sessionId: 'test' },
    {
      botSession: async () => 'test',
      recent: async () => ({ session: 'test', rows }),
    },
    { authorised: async () => true, mirror: async (...args) => sent.push(args) },
    () => now,
  )
  return { sync, sent }
}
for (const length of [32, 224, 2048, 40000]) {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    timestamp: now / 1000 - 100 + i,
    id: String(i),
    text: 'a'.repeat(length) + '🎧"\n' + i,
  }))
  const pair = versions.map((v) => setup(v, rows))
  for (const p of pair) await p.sync.recentTick()
  assert.equal(pair[0].sent.length, 1)
  assert.deepEqual(pair[0].sent, pair[1].sent)
  const sizes = pair.map((p) => p.sent[0][0].rows.length)
  const times = [[], []]
  for (let trial = 0; trial < 12; trial++)
    for (const v of trial % 2 ? [0, 1] : [1, 0]) {
      const start = performance.now()
      for (let j = 0; j < 10; j++) await pair[v].sync.recentTick()
      if (trial >= 3) times[v].push((performance.now() - start) / 10)
    }
  for (const p of pair) assert.equal(p.sent.length, 1)
  console.log(
    JSON.stringify({
      length,
      kept: sizes[0],
      medianMs: times.map((t) => Number(t.sort((a, b) => a - b)[4].toFixed(3))),
    }),
  )
}
