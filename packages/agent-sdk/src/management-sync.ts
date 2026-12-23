import type { LocalStore } from './local-store.js'

// Use the same seven-day window for the transcript, retries and incoming commands.
export const HERMES_HISTORY_MS = 7 * 24 * 60 * 60 * 1000

export function isDirectHistory(timestamp: number) {
  return timestamp > 0 && timestamp < Date.now() - HERMES_HISTORY_MS
}

type Gap = { from?: string; to?: string }
type Position = { token?: string; gaps: Gap[] }

/** Direct Chat never writes to the social journal. Keep its Matrix position and
 * any missing ranges together, independently of the Hermes transcript cursor. */
export class ManagementSync {
  private readonly key: string
  private running = false
  private stopped = false
  private work?: Promise<void>

  constructor(
    private store: LocalStore,
    roomId: string,
    savedToken: string | null,
    legacyGap: boolean,
    private page: (gap: Gap) => Promise<string | null>,
  ) {
    this.key = 'management_sync:' + roomId
    const existing = store.get<Position>(this.key)
    // On upgrade, bot.json already tracks the last successfully processed /sync.
    // Older unresolved gaps have no start position. Recover those once.
    if (!existing || legacyGap)
      store.set(this.key, {
        token: existing?.token ?? savedToken ?? undefined,
        gaps: legacyGap ? [{ from: savedToken ?? undefined }] : [],
      })
  }

  private position() {
    return this.store.get<Position>(this.key)!
  }

  get pending() {
    return this.position().gaps.length > 0
  }

  // Called after live handlers have journalled their work, before matrix-bot-sdk
  // saves next_batch. Recover a failed batch too: the SDK advances in memory.
  record(next: string, missingFrom?: string) {
    const position = this.position()
    if (!next || position.token === next) return
    if (missingFrom) position.gaps.push({ from: missingFrom, to: position.token })
    this.store.set(this.key, { token: next, gaps: position.gaps })
    if (missingFrom) this.recover()
  }

  recover() {
    if (this.stopped || this.running || !this.pending) return
    this.running = true
    this.work = this.drain()
      .catch(() => {
        // Keep the last completed page for the normal recovery timer or restart.
        console.warn('Direct Chat history recovery will retry. Saved position retained.')
      })
      .finally(() => {
        this.running = false
      })
  }

  private async drain() {
    while (!this.stopped) {
      const gap = this.position().gaps[0]
      if (!gap) return
      const end = await this.page(gap)
      // A second limited sync may have arrived while this page was in flight.
      const position = this.position()
      if (!end || end === gap.to) position.gaps.shift()
      else {
        if (end === gap.from) throw new Error('Matrix history cursor did not advance')
        position.gaps[0] = { ...gap, from: end }
      }
      this.store.set(this.key, position)
    }
  }

  stop() {
    this.stopped = true
  }

  async idle() {
    await this.work
  }
}
