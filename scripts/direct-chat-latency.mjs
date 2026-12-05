// Run on the connector host with Node 22.13+ and the path to its activity.json.sqlite.
import { DatabaseSync } from 'node:sqlite'

const path = process.argv[2]
if (!path) throw new Error('Usage: node scripts/direct-chat-latency.mjs <activity.json.sqlite>')
const db = new DatabaseSync(path, { readOnly: true })
try {
  // Only stage intervals leave SQLite. Text, account IDs and capabilities stay in the store.
  const rows = db
    .prepare(
      `
    WITH turns AS (
      SELECT CASE WHEN key GLOB 'assistant_chat_job:*' THEN 'GrokBot' ELSE 'Hermes' END AS harness,
             json_extract(value, '$.receivedAt') AS received,
             json_extract(value, '$.admittedAt') AS admitted,
             json_extract(value, '$.resultAt') AS result,
             json_extract(value, '$.sentAt') AS sent,
             json_extract(value, '$.mirrorObservedAt') AS mirrored
        FROM local_state
       WHERE (key GLOB 'assistant_chat_job:*' OR key GLOB 'hermes_control:*')
         AND json_type(value, '$.id') = 'text'
    )
    SELECT harness, 'Connector received to harness accepted' AS stage, admitted - received AS ms FROM turns
    UNION ALL SELECT harness, 'Harness accepted to result saved', result - admitted FROM turns
    UNION ALL SELECT harness, 'Result saved to Matrix send confirmed', sent - result FROM turns
    UNION ALL SELECT harness, 'Result saved to mirror catch-up observed', mirrored - result FROM turns
  `,
    )
    .iterate()
  const groups = new Map()
  for (const { harness, stage, ms } of rows) {
    if (!Number.isFinite(ms) || ms < 0) continue
    const name = harness + ' / ' + stage
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(ms)
  }
  const report = Array.from(groups, ([stage, samples]) => {
    samples.sort((a, b) => a - b)
    const percentile = (p) => samples[Math.ceil(samples.length * p) - 1]
    return { stage, samples: samples.length, p50_ms: percentile(0.5), p95_ms: percentile(0.95) }
  })
  console.log(JSON.stringify(report, null, 2))
} finally {
  db.close()
}
