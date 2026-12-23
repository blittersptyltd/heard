import type { LocalStore } from './local-store.js'

const DAY = 86_400_000
// Outside the range of JS timestamps. Older SDKs also skip these rows and
// can still wake them by setting retry_at to zero when the room key arrives.
const ARCHIVED = Number.MAX_SAFE_INTEGER

type Pending = { id: string; room_id: string; value: string }

/** The original ciphertext stays in encrypted_retry until it is handled.
 * Keep scheduling metadata separate so older SDKs can still read the store. */
export class EncryptedRetry {
  // A key can arrive between starting a decrypt and handling its rejection.
  private keyGeneration = 0

  constructor(private store: LocalStore) {
    store.db.exec(`
      CREATE TABLE IF NOT EXISTS encrypted_retry (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS encrypted_history_wait (
        id TEXT PRIMARY KEY REFERENCES encrypted_retry(id) ON DELETE CASCADE,
        room_id TEXT NOT NULL, session_id TEXT NOT NULL, retry_at INTEGER NOT NULL, reason TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS history_key ON encrypted_history_wait(room_id,session_id);
      CREATE INDEX IF NOT EXISTS history_due ON encrypted_history_wait(retry_at);
    `)
    // Only old Direct Chat or pre-observation profile events ever enter this
    // table. Preserve pending key notifications (zero) and transient failures.
    store.db
      .prepare(
        `
      UPDATE encrypted_history_wait SET retry_at=?
      WHERE reason='missing_key' AND retry_at>0 AND retry_at<?
    `,
      )
      .run(ARCHIVED, ARCHIVED)
  }

  get generation() {
    return this.keyGeneration
  }

  add(roomId: string, event: { event_id: string; unsigned?: { redacted_because?: unknown } }) {
    const id = JSON.stringify([roomId, event.event_id])
    if (event.unsigned?.redacted_because) return this.done(id)
    this.store.db
      .prepare('INSERT OR IGNORE INTO encrypted_retry VALUES (?,?,?)')
      .run(id, roomId, JSON.stringify(event))
  }

  done(id: string) {
    this.store.db.prepare('DELETE FROM encrypted_retry WHERE id=?').run(id)
  }

  /** A room key notification is a hint only. The Matrix SDK still authenticates
   * and decrypts the event. Match both room and session, including archived rows. */
  keyArrived(message: { type?: string; content?: { room_id?: unknown; session_id?: unknown } }) {
    if (message?.type !== 'm.room_key' && message?.type !== 'm.forwarded_room_key') return
    const room = message.content?.room_id
    const session = message.content?.session_id
    if (typeof room !== 'string' || typeof session !== 'string') return
    this.keyGeneration++
    this.store.db
      .prepare('UPDATE encrypted_history_wait SET retry_at=0 WHERE room_id=? AND session_id=?')
      .run(room, session)
  }

  defer(row: Pending, session: string, error: unknown, generation: number) {
    // Keep the current attempt eligible for another pass if key state changed.
    if (generation !== this.keyGeneration) return
    // Retain only an aggregate-friendly category, never SDK error text or keys.
    const message = error instanceof Error ? error.message : ''
    const reason =
      /missing.*(room key|session)|no .*session|can't find the room key|room key.*(missing|not found)|unknown message index|room key.*has(n't| not) been/i.test(
        message,
      )
        ? 'missing_key'
        : 'decryption_failed'
    this.store.db
      .prepare(
        `INSERT OR REPLACE INTO encrypted_history_wait (id,room_id,session_id,retry_at,reason)
      SELECT id,room_id,?,?,? FROM encrypted_retry WHERE id=?`,
      )
      .run(session, reason === 'missing_key' ? ARCHIVED : Date.now() + DAY, reason, row.id)
  }

  batch(): Pending[] {
    const db = this.store.db
    // Rotate over unresolved live events, even if the first 100 cannot decrypt.
    const cursor = this.store.get<number>('encrypted_retry_cursor') ?? 0
    const query =
      db.prepare(`SELECT e.rowid AS position, e.id,e.room_id,e.value FROM encrypted_retry e
      WHERE e.rowid > ? AND NOT EXISTS (SELECT 1 FROM encrypted_history_wait w WHERE w.id=e.id)
      ORDER BY e.rowid LIMIT 100`)
    let active = query.all(cursor)
    if (!active.length && cursor) active = query.all(0)
    const next = active.length === 100 ? Number(active.at(-1)!.position) : 0
    if (next !== cursor) this.store.set('encrypted_retry_cursor', next)
    const history = db
      .prepare(
        `SELECT e.id,e.room_id,e.value FROM encrypted_history_wait w
      JOIN encrypted_retry e ON e.id=w.id WHERE w.retry_at<=? ORDER BY w.retry_at LIMIT 20`,
      )
      .all(Date.now())
    return [...active, ...history] as Pending[]
  }

  status(directRoomId?: string) {
    const counts = this.store.db
      .prepare(
        `SELECT (SELECT count(*) FROM encrypted_retry) AS total,
          count(*) AS history,
          count(*) FILTER (WHERE room_id=? AND retry_at=?) AS archived_direct,
          count(*) FILTER (WHERE room_id=? AND retry_at<>?) AS deferred_direct,
          count(*) FILTER (WHERE retry_at=?) AS archived
        FROM encrypted_history_wait`,
      )
      .get(directRoomId ?? null, ARCHIVED, directRoomId ?? null, ARCHIVED, ARCHIVED)!
    const history = Number(counts.history)
    const archived = Number(counts.archived)
    return {
      undecryptableEvents: Number(counts.total),
      pendingDecryption: Number(counts.total) - history,
      deferredProfileHistory: history - archived - Number(counts.deferred_direct),
      deferredDirectHistory: Number(counts.deferred_direct),
      archivedProfileHistory: archived - Number(counts.archived_direct),
      archivedDirectHistory: Number(counts.archived_direct),
    }
  }
}
