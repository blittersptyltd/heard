import { createHash } from 'node:crypto'
import type { LocalStore } from './local-store.js'
import type { ControlConfig, ControlRoom } from './hermes-control.js'
import type { HermesTransport } from './hermes-client.js'

type Cursor = { session: string; cursor?: string; epoch: number; index: number; sources?: string[] }
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

/** An authoritative display projection, never an instruction queue or another model session. */
export class HermesDesktopSync {
  private prefix: string
  private busy = false
  private streaming = false
  private startedAt: number
  constructor(
    private store: LocalStore,
    private config: ControlConfig,
    private hermes: HermesTransport,
    private room: ControlRoom,
    private now: () => number = Date.now,
  ) {
    this.prefix = `hermes_mirror:${store.get<string>('hermes_control_namespace') ?? hash(JSON.stringify(config))}:`
    this.startedAt = store.get<number>(this.prefix + 'started') ?? now()
    store.set(this.prefix + 'started', this.startedAt)
  }

  async streamTick() {
    if (this.streaming || !this.hermes.live || !this.room.live) return
    this.streaming = true
    try {
      if (!(await this.room.authorised())) return
      const session = this.config.sessionId
      if ((await this.hermes.botSession()) !== session) return
      const live = await this.hermes.live(session)
      if (this.config.sessionId === session && (await this.room.authorised()))
        await this.room.live({ version: 1, ...live, expiresAt: this.now() + 15_000 })
    } finally {
      this.streaming = false
    }
  }

  async tick() {
    if (this.busy || !this.hermes.transcript || !this.room.mirror) return
    this.busy = true
    try {
      this.store.set(this.prefix + 'healthy', false)
      if (!(await this.room.authorised())) return
      const session = this.config.sessionId
      if ((await this.hermes.botSession()) !== session)
        throw new Error('Bot Chat changed; waiting for canonical binding reconciliation.')
      let state = this.store.get<Cursor>(this.prefix + 'cursor')
      if (!state || state.session !== session) {
        state = { session, epoch: Math.max(this.now(), (state?.epoch ?? 0) + 1), index: 0 }
        this.store.set(this.prefix + 'cursor', state)
      }
      // Bounded catch-up, including existing history. The cursor preserves canonical row
      // order even when timestamps are identical or Hermes rewrites them during compaction.
      for (let pageNumber = 0; pageNumber < 4; pageNumber++) {
        const page = await this.hermes.transcript(session, state.cursor)
        if (page.session !== session) throw new Error('Unexpected transcript session.')
        if (page.reset && state.cursor) {
          state = { session, epoch: Math.max(this.now(), state.epoch + 1), index: 0 }
          // Persist the generation before any sends: crash/retry uses the same IDs.
          this.store.set(this.prefix + 'cursor', state)
        }
        let index: number = state.index
        let turnSources: string[] = state.sources ?? []
        for (const row of page.rows) {
          if (row.role === 'user')
            turnSources = row.submissionId
              ? (this.store.get<string[]>(`hermes_submission:${row.submissionId}`) ?? [])
              : []
          const sources = turnSources
          let body = row.text
          const images: import('./media.js').HeardAttachment[] = []
          for (const reference of row.images ?? []) {
            if (!this.hermes.displayImage || !this.room.mirrorImage) break
            if (!(await this.room.authorised()) || this.config.sessionId !== session) return
            const cacheKey = this.prefix + 'image:' + reference.id
            let image = this.store.get<import('./media.js').HeardAttachment>(cacheKey)
            if (!image) {
              const source = await this.hermes.displayImage(session, reference.id)
              if (!source) continue // Missing/oversized files remain explicit transcript references.
              image = await this.room.mirrorImage(source.data, source.mimetype, reference.id)
              this.store.set(cacheKey, image)
            }
            images.push(image)
            body = body
              .replace(reference.reference, '')
              .replace(/!?\[([^\]]*)\]\(\)/g, '$1')
              .trim()
          }
          // Code-point chunks bound the UTF-8/encryption overhead below Matrix's event limit.
          const points = Array.from(body)
          const parts = Math.max(1, Math.ceil(points.length / 6000))
          for (let part = 0; part < parts; part++) {
            if (!(await this.room.authorised()) || this.config.sessionId !== session) return
            const content = {
              version: 1,
              session,
              epoch: state.epoch,
              index,
              startedAt: this.startedAt,
              rowId: row.id,
              role: row.role,
              ...(row.kind ? { kind: row.kind } : {}),
              timestamp: row.timestamp * 1000,
              text: points.slice(part * 6000, (part + 1) * 6000).join(''),
              part,
              parts,
              ...(part === 0 && images.length ? { images } : {}),
              sourceEventIds: sources,
            }
            await this.room.mirror(
              content,
              `${this.prefix}${state.epoch}:${index}:${part}:${hash(JSON.stringify(content))}`,
            )
          }
          index++
        }
        state = { ...state, cursor: page.cursor, index, sources: turnSources }
        this.store.set(this.prefix + 'cursor', state)
        if (page.caughtUp ?? !page.rows.length) {
          const commit = {
            version: 1,
            session,
            epoch: state.epoch,
            startedAt: this.startedAt,
            total: state.index,
            commit: true,
          }
          if (this.config.sessionId !== session || !(await this.room.authorised())) return
          await this.room.mirror(commit, `${this.prefix}commit:${state.epoch}:${state.index}`)
          this.store.set(this.prefix + 'healthy', true)
          this.store.set(this.prefix + 'caught-up-at', this.now())
          break
        }
      }
    } finally {
      this.busy = false
    }
  }
}
