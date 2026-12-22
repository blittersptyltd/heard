// Run from a checkout of d20ef60 after building @heard/agent-sdk.
// Synthetic data only. Load a temporary copy of the compiled module for each variant.
import { strict as assert } from 'node:assert'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
const sdk = fileURLToPath(new URL('../../packages/agent-sdk/', import.meta.url))
const source = readFileSync(join(sdk, 'dist/activity.js'), 'utf8')
const folder = mkdtempSync(join(tmpdir(), 'heard-inbox-bench-'))
const original = source.indexOf('return events\n', source.indexOf('    effective() {'))
const end = source.indexOf('const content = edit?.content', original)
assert(original > 0 && end > original, 'Unexpected compiler output. Check SDK revision.')
// Rebuild both indexes per call so no state survives a redaction or a change of room.
const prototype =
  source.slice(0, original) +
  `
const edits=new Map()
for(const change of events){
 const r=relation(change)
 if(r.rel_type!=='m.replace'||typeof r.event_id!=='string')continue
 const id=JSON.stringify([change.roomId,change.sender,r.event_id])
 if(!edits.has(id)||edits.get(id).origin_server_ts<change.origin_server_ts)edits.set(id,change)
}
return events.filter(e=>relation(e).rel_type!=='m.replace').map(e=>{
 const edit=edits.size?edits.get(JSON.stringify([e.roomId,e.sender,e.event_id])):undefined
` +
  source.slice(end)
const indexed = prototype
  .replace(
    'const ownPosts = new Set(',
    `
const parents=new Map(events.map(e=>[key(e.roomId,e.event_id),e]))
const ownPosts = new Set(`,
  )
  .replace(
    /const parent = events\.find\(.*?;\n/,
    `
const ref=relation(e).event_id
const parent=typeof ref==='string'?parents.get(key(e.roomId,ref)):undefined;
`,
  )
assert(!indexed.includes('const parent = events.find(') && indexed.includes('parents.get('))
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
  for (const dep of ['agent-cap', 'local-store', 'media', 'room-modes', 'links'])
    symlinkSync(join(sdk, 'dist', dep + '.js'), join(folder, dep + '.js'))
  symlinkSync(join(sdk, 'node_modules'), join(folder, 'node_modules'), 'dir')
  const variants = []
  for (const [name, src] of Object.entries({ original: source, indexed })) {
    const file = join(folder, name + '.mjs')
    writeFileSync(file, src)
    const { AgentActivity } = await import(pathToFileURL(file))
    variants.push(new AgentActivity(join(folder, name + '.json'), () => '@me:test'))
  }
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
