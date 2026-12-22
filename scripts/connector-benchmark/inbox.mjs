// Verify outputs and compare the previous published SDK with the local build.
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentActivity as baseline } from './baseline.mjs'
import { AgentActivity } from '../../packages/agent-sdk/dist/activity.js'
const folder = mkdtempSync(join(tmpdir(), 'heard-inbox-bench-'))
function fixture(n) {
  const events = []
  for (let i = 0; i < n; i++) {
    const event = {
      roomId: '!room' + (Math.floor(i / 20) % 4) + ':test',
      roomKind: 'dm',
      event_id: '$' + i,
      origin_server_ts: 1700000000000 + i,
      sender: i % 2 ? '@other:test' : '@me:test',
      type: 'm.room.message',
      content: { body: 'Message ' + i, msgtype: 'm.text' },
    }
    if (i % 20 === 19)
      event.content = {
        'm.relates_to': { rel_type: 'm.replace', event_id: '$' + (i - 2) },
        'm.new_content': { body: 'Edited ' + i, msgtype: 'm.text' },
      }
    if (i % 20 === 15) {
      event.type = 'au.heard.dm.like'
      event.content = { eventId: '$' + (i - 1), liked: true, version: 1 }
    }
    if (i % 20 === 13)
      event.content['m.relates_to'] = { rel_type: 'm.thread', event_id: '$' + (i - 3) }
    if (i % 100 === 9) {
      event.type = 'm.room.redaction'
      event.content = { redacts: '$' + (i - 2) }
    }
    events.push(event)
  }
  return events
}
try {
  const variants = [baseline, AgentActivity].map(
    (Ctor, i) => new Ctor(join(folder, i + '.json'), () => '@me:test'),
  )
  for (const n of [213, 1000, 3867]) {
    const input = fixture(n)
    for (const a of variants) a.state.events = structuredClone(input)
    for (const op of ['inbox', 'scorecard']) {
      const call = (a) => (op === 'inbox' ? a.inbox(50, true, true) : a.scorecard(1700000100000))
      assert.deepEqual(call(variants[0]), call(variants[1]))
      const times = [[], []]
      for (let cycle = 0; cycle < 12; cycle++)
        for (const v of cycle % 2 ? [1, 0] : [0, 1]) {
          const start = performance.now()
          call(variants[v])
          const ms = performance.now() - start
          if (cycle >= 3) times[v].push(ms)
        }
      console.log(
        JSON.stringify({
          events: n,
          op,
          medianMs: times.map((t) => Number(t.sort((a, b) => a - b)[4].toFixed(3))),
        }),
      )
    }
  }
  for (const a of variants) a.store.db.close()
} finally {
  rmSync(folder, { recursive: true, force: true })
}
