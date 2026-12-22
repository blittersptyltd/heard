// Force a dirty pass with a single pending DM and a variable number of old tasks.
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as previous from './baseline.mjs'
import { AgentRuntime } from '../../packages/agent-sdk/dist/runtime.js'
import { AgentActivity } from '../../packages/agent-sdk/dist/activity.js'
const folder = mkdtempSync(join(tmpdir(), 'heard-tasks-'))
try {
  for (const n of [972, 10000]) {
    const inputs = [previous, { AgentRuntime, AgentActivity }].map((sdk, i) => {
      const activity = new sdk.AgentActivity(join(folder, n + '-' + i + '.json'), () => '@me:test')
      const runtime = new sdk.AgentRuntime(activity, undefined, { now: () => 100000 })
      const add = activity.store.db.prepare(
        "INSERT INTO runtime_tasks(id,value,priority,available_at,status) VALUES(?,?,0,0,'completed')",
      )
      activity.store.transaction(() => {
        for (let j = 0; j < n; j++)
          add.run(
            'dm:' + j,
            JSON.stringify({
              id: 'dm:' + j,
              activityIds: ['activity' + j],
              createdAt: j,
              kind: 'dm',
            }),
          )
      })
      const call = () => runtime.collect()
      const mark = (id) =>
        activity.ingest({
          event_id: '$pending',
          roomId: '!a:test',
          roomKind: 'dm',
          type: 'm.room.message',
          sender: '@other:test',
          origin_server_ts: 1000,
          content: { body: String(id) },
        })
      return { activity, call, mark, runtime }
    })
    const times = [[], []]
    for (let trial = 0; trial < 12; trial++)
      for (const v of trial % 2 ? [0, 1] : [1, 0]) {
        inputs[v].mark(trial)
        const start = performance.now()
        inputs[v].call()
        const duration = performance.now() - start
        if (trial >= 3) times[v].push(duration)
        assert.equal(inputs[v].runtime.status().pendingTasks, 1)
      }
    for (const input of inputs) input.activity.store.db.close()
    console.log(
      JSON.stringify({
        tasks: n,
        medianMs: times.map((t) => Number(t.sort((a, b) => a - b)[4].toFixed(3))),
      }),
    )
  }
} finally {
  rmSync(folder, { recursive: true, force: true })
}
