import { createHash } from 'node:crypto'
import type { LocalStore } from './local-store.js'
import type { HermesTranscript } from './hermes-transcript.js'
import type { HeardAttachment } from './media.js'
import { HERMES_HISTORY_MS } from './management-sync.js'

type Row = HermesTranscript['rows'][number]
type Entry = { digest: string; slot: number; timestamp: number }
type State = {
  session: string
  cursor?: string
  sources: string[]
  epoch: number
  entries: Entry[]
}
type Pass = State & { reset: boolean; reuse: Map<string, Entry>; batch: object[]; bytes: number }
const hash = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Order is independent of storage. A rewrite usually leaves almost all the
// same immutable rows in the same order, so contiguous runs cost one pair.
function ranges(entries: Entry[]) {
  const runs: [number, number][] = []
  for (const { slot } of entries) {
    const last = runs.at(-1)
    if (last && last[0] + last[1] === slot) last[1]++
    else runs.push([slot, 1])
  }
  return runs
}

/** Publish immutable parts before a single ordered commit. A partial pass
 * is invisible. Only digests, source bindings and positions persist locally. */
export class HermesWindow {
  private pass?: Pass
  constructor(
    private store: LocalStore,
    private prefix: string,
    private startedAt: number,
    private now: () => number,
  ) {}

  async tick(
    session: string,
    read: (cursor?: string) => Promise<HermesTranscript>,
    project: (row: Row) => Promise<{ body: string; images: HeardAttachment[] }>,
    publish: (content: object, id: string) => Promise<void>,
    changed: () => void,
  ) {
    const key = this.prefix + 'window'
    const stored = this.store.get<State>(key)
    const previous = stored?.session === session ? stored : undefined
    const since = this.now() - HERMES_HISTORY_MS
    const start = (reset: boolean): Pass => ({
      session,
      reset,
      cursor: reset ? undefined : previous?.cursor,
      epoch: previous?.epoch ?? 0,
      sources: reset ? [] : (previous?.sources ?? []),
      entries: reset ? [] : (previous?.entries.filter((e) => e.timestamp >= since) ?? []),
      reuse: new Map(reset ? previous?.entries.map((e) => [e.digest, e]) : []),
      batch: [],
      bytes: 0,
    })
    let pass = this.pass?.session === session ? this.pass : start(!previous)
    // If any read, upload, permission check or send fails, restart from
    // the last committed cursor. Never resume a half-mutated in-memory pass.
    this.pass = undefined
    const header = { version: 2, session, startedAt: this.startedAt }
    const send = (content: object) => publish(content, this.prefix + 'window:' + hash(content))
    const flush = async () => {
      if (!pass.batch.length) return
      await send({ ...header, batch: pass.batch })
      pass.batch = []
      pass.bytes = 0
    }
    for (let i = 0; i < 8; i++) {
      const page = await read(pass.cursor)
      if (page.session !== session) throw new Error('Unexpected transcript session.')
      if (page.reset) pass = start(true)
      for (const row of page.rows) {
        if (row.role === 'user')
          pass.sources = row.submissionId
            ? (this.store.get<string[]>('hermes_submission:' + row.submissionId) ?? [])
            : []
        const timestamp = row.timestamp * 1000
        if (row.kind || timestamp < since) continue
        const { body, images } = await project(row)
        const meta = { rowId: row.id, role: row.role, timestamp, sourceEventIds: pass.sources }
        const digest = hash({ meta, body, images })
        const existing = pass.reuse.get(digest)
        if (existing) {
          pass.entries.push(existing)
          pass.reuse.delete(digest)
          continue
        }
        // Reserve before sending so an interrupted multipart upload can
        // never be mistaken for a later correction in the same session.
        const slotKey = this.prefix + 'next-slot'
        const slot = this.store.get<number>(slotKey) ?? 0
        this.store.set(slotKey, slot + 1)
        pass.entries.push({ digest, slot, timestamp })
        const points = Array.from(body)
        const parts = Math.max(1, Math.ceil(points.length / 6000))
        for (let part = 0; part < parts; part++) {
          const item = {
            ...meta,
            index: slot,
            part,
            parts,
            text: points.slice(part * 6000, (part + 1) * 6000).join(''),
            ...(part === 0 && images.length ? { images } : {}),
          }
          const bytes = Buffer.byteLength(JSON.stringify(item)) + 1
          if (pass.bytes + bytes > 32000 || pass.batch.length >= 80) await flush()
          if (bytes > 39000) throw new Error('Transcript part too large.')
          pass.batch.push(item)
          pass.bytes += bytes
        }
      }
      pass.cursor = page.cursor
      if (!(page.caughtUp ?? !page.rows.length)) continue
      const entries = pass.entries.filter((e) => e.timestamp >= since)
      const different =
        !previous ||
        entries.length !== previous.entries.length ||
        entries.some((entry, index) => entry.slot !== previous.entries[index]?.slot)
      if (different) {
        await flush()
        if (pass.reset) {
          const old = this.store.get<{ epoch: number }>(this.prefix + 'cursor')
          const recent = this.store.get<{ epoch: number }>(this.prefix + 'recent-commit')
          pass.epoch = Math.max(this.now(), (old?.epoch ?? 0) + 1, (recent?.epoch ?? 0) + 1)
        }
        const revisionKey = this.prefix + 'window-revision'
        const revision = (this.store.get<number>(revisionKey) ?? 0) + 1
        this.store.set(revisionKey, revision)
        const commit = {
          ...header,
          commit: true,
          epoch: pass.epoch,
          revision,
          total: entries.length,
          ranges: ranges(entries),
        }
        if (Buffer.byteLength(JSON.stringify(commit)) > 39000)
          throw new Error('Transcript ordering too large.')
        await send(commit)
        changed()
      }
      const state = { session, cursor: pass.cursor, epoch: pass.epoch, sources: pass.sources }
      if (different || pass.reset || previous?.cursor !== state.cursor) {
        this.store.set(key, { ...state, entries })
        this.store.set(this.prefix + 'cursor', { ...state, index: entries.length })
      }
      this.store.set(this.prefix + 'healthy', true)
      this.store.set(this.prefix + 'caught-up-at', this.now())
      return true
    }
    this.pass = pass
  }
}
