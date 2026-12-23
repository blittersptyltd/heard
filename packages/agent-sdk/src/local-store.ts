import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function sqliteCode(error: unknown) {
  if (!(error instanceof Error) || !('errcode' in error)) return
  const code = error.errcode
  return typeof code === 'number' && Number.isInteger(code) && code > 0 && code <= 65535
    ? code
    : undefined
}

/** Private durable state on the agent's machine. Never sent to Heard. */
export class LocalStore {
  readonly db: DatabaseSync

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(path)
    try {
      chmodSync(path, 0o600)
      // Acquiring WAL can itself contend with the first reader after the last
      // connection closes. Install the busy handler before touching the schema.
      this.db.exec('PRAGMA busy_timeout = 5000')
      const deadline = performance.now() + 5000
      for (let attempt = 0; ; attempt++) {
        try {
          this.db.exec(`
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS local_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS activity_events (id TEXT PRIMARY KEY, value TEXT NOT NULL);
          `)
          break
        } catch (error) {
          // SQLite can skip its busy handler during recovery. Retry only this
          // idempotent setup, never journal writes or a submitted operation.
          const code = sqliteCode(error)
          const delay = 25 * (attempt + 1)
          const remaining = Math.floor(deadline - performance.now() - delay)
          if (!code || ![5, 6].includes(code & 255) || attempt >= 2 || remaining <= 0) throw error
          console.warn(`Heard database startup retry=${attempt + 1} sqlite=${code}`)
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delay)
          this.db.exec(`PRAGMA busy_timeout = ${remaining}`)
        }
      }
      this.db.exec('PRAGMA busy_timeout = 5000')
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  get<T>(key: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM local_state WHERE key = ?').get(key)
    return row ? (JSON.parse(String(row.value)) as T) : undefined
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT OR REPLACE INTO local_state VALUES (?, ?)')
      .run(key, JSON.stringify(value))
  }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Import the former journal once, preserving pending replies and acknowledgements. */
  importJournal(path: string): unknown {
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return undefined
    }
  }
}
