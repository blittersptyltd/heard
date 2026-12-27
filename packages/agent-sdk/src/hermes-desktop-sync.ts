import type { PhotoPreview } from './hermes-photo-preview.js'
import type { HeardAttachment } from './media.js'
import { HermesWindow } from './hermes-window.js'
import type { HermesTranscript } from './hermes-transcript.js'
import { createHash } from 'node:crypto'
import type { LocalStore } from './local-store.js'
import type { ControlConfig, ControlRoom } from './hermes-control.js'
import type { HermesTransport } from './hermes-client.js'
import { HERMES_HISTORY_MS } from './management-sync.js'

type Cursor = { session: string; cursor?: string; epoch: number; index: number; sources?: string[] }
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

// Hermes adds internal attachment paths to user transcript rows. Never mirror
// those paths or the generated screenshot labels into a conversation.
function displayText(row: { role: string; text: string }) {
  if (row.role !== 'user') return row.text
  // Hermes saves the injected compact card or on-demand fields with the owner turn.
  // Anchor on the generated header so ordinary mentions of "Owner message:" survive.
  const text = row.text.replace(
    /^\s*Liven character reference(?: \(voice and background only\):\r?\n|: )[\s\S]*?\r?\n\r?\nOwner message:\r?\n/,
    '',
  )
  if (!text.includes('[Image attached at:')) return text
  const lines = text.split(/\r?\n/)
  const isPath = (line: string) =>
    /^\[Image attached at: (?:\/|[A-Za-z]:[\\/]).+\]$/.test(line.trim())
  if (!lines.some(isPath)) return text
  return (
    lines
      .filter((line) => !isPath(line) && line.trim() !== '[screenshot]')
      .join('\n')
      .trim() || 'Image'
  )
}

/** An authoritative display projection, never an instruction queue or another model session. */
export class HermesDesktopSync {
  private prefix: string
  private busy = false
  private streaming = false
  private publishedReplies = new Set<string>()
  private readingRecent = false
  private wake = new AbortController()
  private completedPreview?: string
  private deliveredPhoto?: { turn: string; row: Record<string, unknown> }
  private imageReads = new Map<string, Promise<HeardAttachment | undefined>>()

  // Interrupt only the recent reader's idle wait. If a read is already running,
  // leave the signal set until the next pass consumes it.
  get recentWake() {
    return this.wake.signal
  }

  private checkingRoom?: Promise<boolean>
  private lookingUpSession?: Promise<{ id: string; revision?: string }>
  private recentCheck?: { session: string; revision: string; at: number; expires: number }
  private invalidation = 0

  invalidateRecent() {
    this.invalidation++
    this.recentCheck = undefined
  }
  private startedAt: number
  constructor(
    private store: LocalStore,
    private config: ControlConfig,
    private hermes: HermesTransport,
    private room: ControlRoom,
    private now: () => number = Date.now,
    private adaptive = true,
    private photoPreview?: PhotoPreview,
  ) {
    this.prefix = `hermes_mirror:${store.get<string>('hermes_control_namespace') ?? hash(JSON.stringify(config))}:`
    this.startedAt = store.get<number>(this.prefix + 'started') ?? now()
    store.set(this.prefix + 'started', this.startedAt)
  }

  hasPublishedReply(session: string, sourceId: string, text: string) {
    return this.publishedReplies.has(JSON.stringify([session, sourceId, hash(text.trim())]))
  }

  // Combine simultaneous preflight reads only. Never reuse an authorization
  // result for the disclosure check after waiting on Hermes.
  private preflight() {
    return (this.checkingRoom ??= this.room.authorised().finally(() => {
      this.checkingRoom = undefined
    }))
  }

  // Concurrent mirror loops share one live lookup. Never cache the result across checks.
  private botSession(): Promise<{ id: string; revision?: string }> {
    return (this.lookingUpSession ??= (
      this.adaptive && this.hermes.botSessionState
        ? this.hermes.botSessionState()
        : this.hermes.botSession().then((id) => ({ id }))
    ).finally(() => {
      this.lookingUpSession = undefined
    }))
  }

  async streamTick() {
    if (this.streaming || !this.hermes.live || !this.room.live) return
    this.streaming = true
    try {
      if (!(await this.preflight())) return
      const session = this.config.sessionId
      if ((await this.botSession()).id !== session) return
      const live = await this.hermes.live(session)
      if (live.session !== session || this.config.sessionId !== session) return
      if (live.active) {
        this.completedPreview = undefined
        this.invalidateRecent()
      } else if (live.phase === 'saving' && live.text && this.hermes.recent && this.room.mirror) {
        // Hermes repeats its final preview until a new turn starts.
        const preview = hash(JSON.stringify([session, live.text]))
        if (preview !== this.completedPreview) {
          this.completedPreview = preview
          this.invalidateRecent()
          this.wake.abort()
        }
      }
      if (this.config.sessionId === session && (await this.room.authorised()))
        await this.room.live({ version: 1, ...live, expiresAt: this.now() + 15_000 })
      return live.active
    } finally {
      this.streaming = false
    }
  }

  /** Current turns must never wait behind a potentially large historical import. */
  async recentTick() {
    if (this.readingRecent || !this.hermes.recent || !this.room.mirror) return
    if (this.wake.signal.aborted) this.wake = new AbortController()
    this.readingRecent = true
    try {
      // Consume the hint before any await. Errors, loss of access and interrupted
      // publication must force a fresh read, even if the previous hint returns.
      const previousCheck = this.recentCheck
      this.recentCheck = undefined
      const generation = this.invalidation
      if (!(await this.preflight())) return
      const session = this.config.sessionId
      const { id, revision } = await this.botSession()
      if (id !== session || this.config.sessionId !== session) return
      const observedAt = this.now()
      // Allow one second of jitter on the aligned five-second poll clock.
      if (
        revision &&
        previousCheck?.session === session &&
        previousCheck.revision === revision &&
        generation === this.invalidation &&
        observedAt >= previousCheck.at &&
        observedAt - previousCheck.at < 29_000 &&
        observedAt < previousCheck.expires
      ) {
        this.recentCheck = previousCheck
        return
      }
      const since = observedAt - HERMES_HISTORY_MS
      let expires = Infinity
      const page = await this.hermes.recent(session)
      if (page.session !== session) throw new Error('Unexpected recent transcript session.')
      const candidates: Record<string, unknown>[] = []
      let sources: string[] = []
      for (const row of page.rows) {
        if (row.kind) continue
        if (row.role === 'user')
          sources = row.submissionId
            ? (this.store.get<string[]>(`hermes_submission:${row.submissionId}`) ?? [])
            : []
        // Keep the source binding across the boundary for a newer reply.
        if (row.timestamp * 1000 < since) continue
        expires = Math.min(expires, row.timestamp * 1000 + HERMES_HISTORY_MS + 1)
        const { body, images } = await this.project(session, row)
        candidates.push({
          rowId: row.id,
          role: row.role,
          timestamp: row.timestamp * 1000,
          text: body,
          ...(row.role === 'assistant' && sources.length
            ? { replyDigest: hash(row.text.trim()) }
            : {}),
          ...(images.length ? { images } : {}),
          sourceEventIds: sources,
        })
      }
      // One self-contained encrypted event: fresh clients must not need older row
      // events which a busy historical import can push out of their loaded timeline.
      const snapshot: Record<string, unknown>[] = []
      const envelope = {
        version: 1,
        recent: true,
        commit: true,
        session,
        epoch: observedAt,
        startedAt: this.startedAt,
        total: 100,
      }
      const bytes = (rows: Record<string, unknown>[]) =>
        Buffer.byteLength(JSON.stringify({ ...envelope, rows }))
      // A provisional row lives only in this recent suffix. Keep its owner
      // row as the overlap anchor so the final transcript replaces the photo.
      const owner = page.rows.at(-1)
      let photo: typeof this.deliveredPhoto
      if (
        this.photoPreview &&
        owner?.role === 'user' &&
        owner.submissionId &&
        sources.length &&
        owner.timestamp * 1000 >= observedAt - 15 * 60_000 &&
        this.room.mirrorImage
      ) {
        // A later tool call can hide the verified terminal result before the
        // transcript has a caption. Keep only the already delivered attachment
        // for this exact request. A newer verified photo takes precedence.
        const turn = JSON.stringify([session, owner.id, owner.submissionId, sources])
        const preview = await this.preview(session, owner, sources).catch(() => undefined)
        const row =
          preview ?? (this.deliveredPhoto?.turn === turn ? this.deliveredPhoto.row : undefined)
        if (row && bytes([candidates.at(-1)!, row]) <= 36_000) {
          candidates.push(row)
          photo = { turn, row }
        }
      }
      // The empty envelope includes both array brackets. Charge one comma per
      // extra row and count UTF-8 bytes after JSON escaping, including any media.
      let used = bytes([])
      for (const candidate of candidates.reverse()) {
        used += Buffer.byteLength(JSON.stringify(candidate)) + (snapshot.length ? 1 : 0)
        if (used > 36_000) {
          if (snapshot.length) break
          const points = Array.from(String(candidate.text))
          const suffix =
            '\n\n[Long reply: full text is available in Hermes Desktop while history sync finishes.]'
          let low = 0,
            high = points.length
          while (low < high) {
            const middle = Math.ceil((low + high) / 2)
            if (
              bytes([{ ...candidate, text: points.slice(0, middle).join('') + suffix }]) <= 36_000
            )
              low = middle
            else high = middle - 1
          }
          candidate.text = points.slice(0, low).join('') + suffix
          if (bytes([candidate]) > 36_000)
            throw new Error('Recent transcript metadata is too large.')
        }
        snapshot.unshift(candidate)
      }
      const fingerprint = hash(JSON.stringify([session, snapshot]))
      const previous = this.store.get<{
        fingerprint: string
        epoch: number
        session?: string
        lastRowId?: string
      }>(this.prefix + 'recent-commit')
      // Update the local freshness marker on every successful observation, but do
      // not write another encrypted snapshot just because the clock advanced.
      // A new transcript generation invalidates older snapshots in the reader.
      const history = this.store.get<Cursor>(this.prefix + 'cursor')
      if (
        previous?.fingerprint !== fingerprint ||
        (history?.session === session && history.epoch > previous.epoch)
      ) {
        const pendingKey = this.prefix + 'recent-pending'
        const pending = this.store.get<{ fingerprint: string; epoch: number }>(pendingKey)
        const epoch =
          pending?.fingerprint === fingerprint
            ? pending.epoch
            : Math.max(
                observedAt,
                (previous?.epoch ?? 0) + 1,
                history?.session === session ? history.epoch : 0,
              )
        this.store.set(pendingKey, { fingerprint, epoch })
        if (!(await this.room.authorised()) || this.config.sessionId !== session) return
        // A slow turn may finish with its original timestamp. Compare transcript order
        // while the last observed row is still visible. On a gap, only alert for a
        // recent reply that arrived after our last successful snapshot.
        const rows = page.rows.filter((row) => !row.kind && row.timestamp * 1000 >= since)
        const lastObserved =
          this.store.get<number>(this.prefix + 'recent-observed-at') ?? previous?.epoch ?? 0
        const lastIndex = rows.findIndex((row) => row.id === previous?.lastRowId)
        const notify =
          previous?.session === session &&
          rows.some(
            (row, index) =>
              row.role === 'assistant' &&
              (lastIndex >= 0 && observedAt - lastObserved <= 300_000
                ? index > lastIndex
                : row.timestamp * 1000 > Math.max(lastObserved, observedAt - 300_000)),
          )
        await this.room.mirror(
          {
            version: 1,
            recent: true,
            commit: true,
            session,
            epoch,
            startedAt: this.startedAt,
            total: snapshot.length,
            rows: snapshot,
          },
          `${this.prefix}recent-commit:${epoch}:${fingerprint}`,
          notify,
        )
        this.store.set(this.prefix + 'recent-commit', {
          fingerprint,
          epoch,
          session,
          lastRowId: rows.at(-1)?.id,
        })
        this.store.set(pendingKey, null)
      }
      if (this.config.sessionId === session) {
        this.deliveredPhoto = photo
        const published = new Set<string>()
        for (const row of snapshot) {
          if (
            row.role !== 'assistant' ||
            !Array.isArray(row.sourceEventIds) ||
            typeof row.replyDigest !== 'string'
          )
            continue
          for (const source of row.sourceEventIds)
            published.add(JSON.stringify([session, source, row.replyDigest]))
        }
        this.publishedReplies = published
        this.store.set(this.prefix + 'recent-observed-at', observedAt)
        if (revision && generation === this.invalidation)
          this.recentCheck = { session, revision, at: observedAt, expires }
      }
    } finally {
      this.readingRecent = false
    }
  }

  private async preview(
    session: string,
    owner: HermesTranscript['rows'][number],
    sources: string[],
  ) {
    const photo = await this.photoPreview!(session, owner)
    if (!photo || this.config.sessionId !== session) return
    const id = hash(JSON.stringify([session, photo.reference]))
    const key = this.prefix + 'preview:' + id
    let image = this.store.get<HeardAttachment>(key)
    if (!image) {
      if (!(await this.room.authorised()) || this.config.sessionId !== session) return
      const bytes = await photo.png()
      if (this.config.sessionId !== session || !(await this.room.authorised())) return
      image = await this.room.mirrorImage!(bytes.toString('base64'), 'image/png', id)
      this.store.set(key, image)
    }
    return {
      rowId: 'preview-' + id,
      role: 'assistant',
      timestamp: photo.timestamp,
      text: '',
      images: [image],
      sourceEventIds: sources,
    }
  }

  private async readImage(session: string, id: string, cacheKey: string) {
    if (!this.hermes.displayImage || !this.room.mirrorImage) return
    if (!(await this.room.authorised()) || this.config.sessionId !== session)
      throw new Error('Management access changed')
    const source = await this.hermes.displayImage(session, id)
    if (!source) return
    if (this.config.sessionId !== session) throw new Error('Management access changed')
    // mirrorImage rechecks room access immediately before the encrypted upload.
    const image = await this.room.mirrorImage(source.data, source.mimetype, id)
    this.store.set(cacheKey, image)
    return image
  }

  private window?: HermesWindow
  private async project(session: string, row: HermesTranscript['rows'][number]) {
    let body = displayText(row)
    const images: HeardAttachment[] = []
    for (const reference of row.images ?? []) {
      if (!this.hermes.displayImage || !this.room.mirrorImage) break
      if (row.role === 'user' && !body.includes(reference.reference)) continue
      // Cached attachments require no file read or upload. The caller still checks
      // access before reading the transcript and again before sending any snapshot.
      const cacheKey = this.prefix + 'image:' + reference.id
      let image = this.store.get<HeardAttachment>(cacheKey)
      if (!image && this.photoPreview && row.role === 'assistant') {
        const id = hash(JSON.stringify([session, reference.reference]))
        image = this.store.get<HeardAttachment>(this.prefix + 'preview:' + id)
        if (image) this.store.set(cacheKey, image)
      }
      if (!image) {
        // History and recent reads can overlap while the same photo is uploading.
        const key = JSON.stringify([session, reference.id])
        let pending = this.imageReads.get(key)
        if (!pending) {
          pending = this.readImage(session, reference.id, cacheKey).finally(() => {
            this.imageReads.delete(key)
          })
          this.imageReads.set(key, pending)
        }
        image = await pending
        if (!image) continue // Missing/oversized files remain explicit transcript references.
      }
      images.push(image)
      body = body
        .replace(reference.reference, '')
        .replace(/!?\[([^\]]*)\]\(\)/g, '$1')
        .trim()
    }

    return { body, images }
  }

  async tick() {
    if (this.busy || this.readingRecent || !this.hermes.transcript || !this.room.mirror) return
    this.busy = true
    try {
      this.store.set(this.prefix + 'healthy', false)
      if (!(await this.preflight())) return
      const session = this.config.sessionId
      if ((await this.botSession()).id !== session)
        throw new Error('Bot Chat changed; waiting for canonical binding reconciliation.')
      if (this.hermes.windowedHistory) {
        this.window ??= new HermesWindow(this.store, this.prefix, this.startedAt, this.now)
        return await this.window.tick(
          session,
          (cursor) => this.hermes.transcript!(session, cursor),
          (row) => this.project(session, row),
          async (content, id) => {
            if (!(await this.room.authorised()) || this.config.sessionId !== session)
              throw new Error('Management access changed')
            await this.room.mirror!(content, id)
          },
          () => this.invalidateRecent(),
        )
      }
      let state = this.store.get<Cursor>(this.prefix + 'cursor')
      if (!state || state.session !== session) {
        this.invalidateRecent()
        state = { session, epoch: Math.max(this.now(), (state?.epoch ?? 0) + 1), index: 0 }
        this.store.set(this.prefix + 'cursor', state)
      }
      // Bounded catch-up, including existing history. The cursor preserves canonical row
      // order even when timestamps are identical or Hermes rewrites them during compaction.
      for (let pageNumber = 0; pageNumber < 4; pageNumber++) {
        const page = await this.hermes.transcript(session, state.cursor)
        if (page.session !== session) throw new Error('Unexpected transcript session.')
        if (page.reset || page.rows.length) this.invalidateRecent()
        if (page.reset && state.cursor) {
          state = { session, epoch: Math.max(this.now(), state.epoch + 1), index: 0 }
          // Persist the generation before any sends: crash/retry uses the same IDs.
          this.store.set(this.prefix + 'cursor', state)
        }
        const since = this.now() - HERMES_HISTORY_MS
        let index: number = state.index
        let turnSources: string[] = state.sources ?? []
        for (const row of page.rows) {
          if (row.role === 'user')
            turnSources = row.submissionId
              ? (this.store.get<string[]>(`hermes_submission:${row.submissionId}`) ?? [])
              : []
          // Advance even on archive-only pages. Keep indices stable if a retry
          // crosses the cutoff after some rows have already been sent.
          if (row.timestamp * 1000 < since) {
            index++
            continue
          }
          const sources = turnSources
          const { body, images } = await this.project(session, row)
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
          return true
        }
      }
    } finally {
      this.busy = false
    }
  }
}
