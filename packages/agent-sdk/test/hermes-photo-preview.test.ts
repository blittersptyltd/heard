import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, it, expect } from 'vitest'
import { localPhotoPreview } from '../src/hermes-photo-preview.js'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function make() {
  const home = mkdtempSync(join(tmpdir(), 'heard-preview-'))
  dirs.push(home)
  const directory = join(home, 'images')
  mkdirSync(join(directory, '.runs'), { recursive: true })
  const id = 'a'.repeat(32)
  const file = join(directory, id + '_00001_.png')
  const record = join(directory, '.runs', id + '.json')
  const data = Buffer.from('89504e470d0a1a0a0011', 'hex')
  writeFileSync(file, data)
  const receipt = {
    phase: 'terminal',
    started_at: new Date(11000).toISOString(),
    heard_preview_sha256: createHash('sha256').update(data).digest('hex'),
    result: { record_path: record, path: file, generation_success: true },
  }
  writeFileSync(record, JSON.stringify(receipt))
  const owner = {
    id: '1',
    role: 'user' as const,
    submissionId: 'heard-job',
    timestamp: 10,
    text: 'Photo',
  }
  const db = new DatabaseSync(join(home, 'state.db'))
  db.exec(
    'CREATE TABLE messages (id INTEGER PRIMARY KEY,session_id TEXT,role TEXT,active INTEGER,tool_name TEXT,timestamp REAL,content TEXT,display_metadata TEXT)',
  )
  db.prepare("INSERT INTO messages VALUES(1,'bot','user',1,NULL,10,'',?)").run(
    JSON.stringify({ submission_id: owner.submissionId }),
  )
  db.prepare("INSERT INTO messages VALUES(2,'bot','tool',1,'terminal',13,?,NULL)").run(
    JSON.stringify({ exit_code: 0, output: 'private tool output\nMEDIA:' + file }),
  )
  db.close()
  return { home, file, data, record, receipt, owner, read: localPhotoPreview(home, directory) }
}
it('accepts a verified local photo only for its current paired submission', async () => {
  const x = make()
  const photo = await x.read('bot', x.owner)
  expect(await photo?.png()).toEqual(x.data)
  expect(photo?.reference).toBe('MEDIA:' + x.file)
  expect(await x.read('other', x.owner)).toBeUndefined()
  expect(await x.read('bot', { ...x.owner, submissionId: 'heard-other' })).toBeUndefined()
  const db = new DatabaseSync(join(x.home, 'state.db'))
  db.exec("INSERT INTO messages VALUES(3,'bot','assistant',1,NULL,14,'Done',NULL)")
  db.close()
  expect(await x.read('bot', x.owner)).toBeUndefined()
})
it('never previews an unmarked, stale, failed or redirected receipt', async () => {
  const x = make()
  for (const change of [
    { heard_preview_sha256: undefined },
    { started_at: new Date(0).toISOString() },
    { result: { ...x.receipt.result, generation_success: false } },
    { result: { ...x.receipt.result, path: '/unrelated.png' } },
  ]) {
    writeFileSync(x.record, JSON.stringify({ ...x.receipt, ...change }))
    expect(await x.read('bot', x.owner)).toBeUndefined()
  }
})
it('rejects changed bytes and symlinks before upload', async () => {
  const x = make()
  const photo = await x.read('bot', x.owner)
  writeFileSync(x.file, Buffer.concat([x.data, Buffer.from('changed')]))
  await expect(photo!.png()).rejects.toThrow()
  rmSync(x.file)
  symlinkSync(x.record, x.file)
  await expect(photo!.png()).rejects.toThrow()
})

it('accepts a standalone media line but never treats a series as a single photo', async () => {
  const x = make()
  const db = new DatabaseSync(join(x.home, 'state.db'))
  const update = db.prepare('UPDATE messages SET content = ? WHERE id = 2')
  const line = 'MEDIA:' + x.file
  update.run(JSON.stringify({ exit_code: 0, output: line + '\r\n' }))
  expect((await x.read('bot', x.owner))?.reference).toBe(line)
  update.run(JSON.stringify({ exit_code: 0, output: line + '\n' + line }))
  expect(await x.read('bot', x.owner)).toBeUndefined()
  db.close()
})

it('accepts only the exact Hermes run-budget suffix on an otherwise valid terminal result', async () => {
  const x = make()
  const db = new DatabaseSync(join(x.home, 'state.db'))
  const update = db.prepare('UPDATE messages SET content = ? WHERE id = 2')
  const notice =
    '\n\n[SYSTEM NOTICE — run time budget nearly exhausted] Run time budget nearly exhausted. ' +
    'Stop new discovery/verification work now. Produce the required final deliverable ' +
    '(answer/JSON/summary) from the state you already have, completing only mandatory writes.'
  const result = { exit_code: 0, error: null, output: 'done\nMEDIA:' + x.file }
  const valid = JSON.stringify(result)
  try {
    update.run(valid + notice)
    expect(await (await x.read('bot', x.owner))?.png()).toEqual(x.data)
    expect(await x.read('bot', { ...x.owner, submissionId: 'heard-other' })).toBeUndefined()
    for (const invalid of [
      valid + notice + '\nMEDIA:' + x.file,
      valid + notice + notice,
      valid + ' trailing text' + notice,
      valid.slice(0, -1) + notice,
      JSON.stringify({ ...result, exit_code: 1 }) + notice,
      JSON.stringify({ ...result, error: 'failed' }) + notice,
      JSON.stringify({ ...result, output: 'done' }) + notice,
    ]) {
      update.run(invalid)
      expect(await x.read('bot', x.owner)).toBeUndefined()
    }
  } finally {
    db.close()
  }
})

it('finds the current verified photo across a tool check but stops at a later reply, request or terminal result', async () => {
  const x = make()
  const db = new DatabaseSync(join(x.home, 'state.db'))
  try {
    db.exec("INSERT INTO messages VALUES(3,'bot','assistant',1,NULL,14,'',NULL)")
    db.exec("INSERT INTO messages VALUES(4,'bot','tool',1,'tool_search',15,'{}',NULL)")
    expect(await (await x.read('bot', x.owner))?.png()).toEqual(x.data)
    for (const [role, tool, content] of [
      ['assistant', null, 'Done'],
      ['user', null, 'Next photo'],
      ['tool', 'terminal', '{}'],
    ] as const) {
      db.prepare("INSERT OR REPLACE INTO messages VALUES(5,'bot',?,1,?,16,?,NULL)").run(
        role,
        tool,
        content,
      )
      expect(await x.read('bot', x.owner)).toBeUndefined()
    }
    expect(await x.read('bot', { ...x.owner, id: '5' })).toBeUndefined()
  } finally {
    db.close()
  }
})
