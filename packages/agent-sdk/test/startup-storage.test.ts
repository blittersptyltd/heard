import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, it, expect, vi } from 'vitest'
import { LocalStore } from '../src/local-store.js'
import { startupReason } from '../src/hermes-lifecycle.js'

const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture(code: number, failures: number) {
  const dir = mkdtempSync(join(tmpdir(), 'heard-startup-test-'))
  dirs.push(dir)
  const path = join(dir, 'store.sqlite')
  const seed = new LocalStore(path)
  seed.set('existing', 'preserved')
  seed.db.close()
  let calls = 0
  const exec = DatabaseSync.prototype.exec
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementation(function (this: DatabaseSync, sql) {
    if (sql.includes('journal_mode')) {
      const timeout = this.prepare('PRAGMA busy_timeout').get()?.['timeout']
      expect(Number(timeout)).toBeGreaterThan(0)
      if (calls++ < failures) throw Object.assign(new Error('PRIVATE-path'), { errcode: code })
    }
    return exec.call(this, sql)
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  return { open: () => new LocalStore(path), calls: () => calls, warn }
}

it.each([261, 6])('retries SQLite contention %d only during setup', (code) => {
  const f = fixture(code, 1)
  const store = f.open()
  try {
    expect(f.calls()).toBe(2)
    expect(store.get('existing')).toBe('preserved')
    expect(store.db.prepare('PRAGMA busy_timeout').get()?.['timeout']).toBe(5000)
    expect(f.warn).toHaveBeenCalledWith(`Heard database startup retry=1 sqlite=${code}`)
  } finally {
    store.db.close()
  }
})
it.each([
  [5, 3],
  [11, 1],
])('bounds retries and releases the handle for SQLite error %d', (code, count) => {
  const f = fixture(code, 10)
  const close = vi.spyOn(DatabaseSync.prototype, 'close')
  expect(f.open).toThrow('PRIVATE-path')
  expect(f.calls()).toBe(count)
  expect(close).toHaveBeenCalledOnce()
})
it('reports only diagnostic codes', () => {
  expect(startupReason(Object.assign(new Error('PRIVATE'), { errcode: 261 }))).toBe('sqlite=261')
  expect(startupReason({ statusCode: 403, body: 'PRIVATE' })).toBe('http=403')
  expect(startupReason({ code: 'ECONNRESET', message: 'PRIVATE' })).toBe('ECONNRESET')
  expect(startupReason({ code: 'PRIVATE', statusCode: 'PRIVATE' })).toBe('unknown')
})
