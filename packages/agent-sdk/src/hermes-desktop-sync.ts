import { createHash } from 'node:crypto'
import type { LocalStore } from './local-store.js'
import type { ControlConfig, ControlRoom } from './hermes-control.js'
import type { HermesTransport } from './hermes-client.js'

type Cursor = { cursor?: string; origin: 'heard' | 'desktop' | 'unknown' }
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

/** A projection into the private room, never an instruction queue or a second model session. */
export class HermesDesktopSync {
  private prefix: string
  private busy = false
  private since: number
  constructor(
    private store: LocalStore,
    private config: ControlConfig,
    private hermes: HermesTransport,
    private room: ControlRoom,
    now: () => number = Date.now,
  ) {
    this.prefix = `hermes_desktop:${hash(JSON.stringify(config))}:`
    // Initial enablement starts from now. Do not guess provenance for legacy history.
    // Keep this boundary across restarts, so messages received while offline catch up.
    this.since = store.get<number>(this.prefix + 'since') ?? now()
    store.set(this.prefix + 'since', this.since)
  }

  async tick() {
    if (this.busy || !this.hermes.transcript) return
    this.busy = true
    try {
      if (!(await this.room.authorised())) return
      if ((await this.hermes.botSession()) !== this.config.sessionId)
        throw new Error('Bot Chat changed; desktop sync binding must be reviewed.')
      // One bounded page per tick keeps chat and approvals responsive during initial catch-up.
      let state = this.store.get<Cursor>(this.prefix + 'cursor') ?? { origin: 'unknown' }
      const page = await this.hermes.transcript(this.config.sessionId, state.cursor)
      if (page.session !== this.config.sessionId) throw new Error('Unexpected transcript session.')
      if (page.reset) state = { origin: 'unknown' }
      for (const row of page.rows) {
        if (row.role === 'user')
          state.origin = row.submissionId?.startsWith('heard-') ? 'heard' : 'desktop'
        if (state.origin !== 'desktop' || row.timestamp * 1000 < this.since) continue
        // Compaction may reissue a physical row ID. Original authoring time and content survive
        // that replay; repeated messages at different times remain separate messages.
        const identity = hash(JSON.stringify([row.role, row.timestamp, row.text]))
        const key = this.prefix + 'sent:' + identity
        if (this.store.get(key)) continue
        const label = row.role === 'user' ? 'You · Hermes Desktop' : 'Hermes Desktop'
        const time = new Date(row.timestamp * 1000).toISOString()
        const chunks = row.text.match(/[\s\S]{1,7000}/g) ?? []
        for (const [index, text] of chunks.entries()) {
          if (!(await this.room.authorised())) return
          await this.room.send(
            `${label} · ${time}${chunks.length > 1 ? ` · ${index + 1}/${chunks.length}` : ''}\n\n${text}`,
            `${this.prefix}${identity}:${index}`,
          )
        }
        // The room's durable action IDs also cover a crash after send but before this commit.
        this.store.set(key, true)
      }
      this.store.set(this.prefix + 'cursor', { cursor: page.cursor, origin: state.origin })
    } finally {
      this.busy = false
    }
  }
}
