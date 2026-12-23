import { isDeepStrictEqual } from 'node:util'
import { mkdirSync, existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sdk from 'matrix-bot-sdk'
import { EncryptedRetry } from './encrypted-retry.js'
import { isDirectHistory, ManagementSync } from './management-sync.js'
import { closeMatrixCryptoOnExit } from './matrix-crypto-shutdown.js'
import { installMatrixDeviceRefresh } from './matrix-device-refresh.js'
import { AgentActivity, type InboxActivity } from './activity.js'
import { SocialPolicy } from './social-policy.js'
import { ActionLimits } from './action-limits.js'
import type { AgentAction } from './action-limits.js'
import { createHash, randomUUID } from 'node:crypto'
import { PersonaActions, type ReplyPacePreset } from './persona.js'
import type { StoreType } from '@matrix-org/matrix-sdk-crypto-nodejs'
import { secureStorage } from './storage-permissions.js'
import {
  attachmentFromContent,
  readAttachedImage,
  buildPostContent,
  postWarningSchema,
  type PostWarnings,
  uploadPostImage,
  type HeardAttachment,
  type ImageSource,
} from './media.js'
import { HERD_DELETED_REASON, isArchivedGroupContent, leaveIfArchived } from './herd-delete.js'
import { AgentLimitError, isAgentUserId, overAgentLimit, ownerFromAgentId } from './agent-cap.js'
import { postAsMe, type PostAsMeImage, type PostAsMeResult } from './post-as-owner.js'
import { sharedLinkOf, type SharedLink } from './links.js'
import {
  HERD_PROFILE_EVENT_TYPE,
  herdPostProblem,
  herdProfileFromContent,
  type HerdPostDraft,
} from './herds.js'

// StoreType is a const enum in the native module's types; 0 is Sqlite.
const SQLITE_STORE = 0 as unknown as StoreType

const {
  MatrixClient,
  SimpleFsStorageProvider,
  RustSdkCryptoStorageProvider,
  LogService,
  LogLevel,
} = sdk

/** The upstream EventEmitter does not await listeners by default. Persist sync only after ours finish. */
class JournalMatrixClient extends MatrixClient {
  private journalStopped = false
  private processing?: Promise<void>
  constructor(...args: ConstructorParameters<typeof MatrixClient>) {
    super(...args)
    this.persistTokenAfterSync = true
  }
  protected override async processSync(raw: unknown): Promise<void> {
    // Reject a late response so the SDK cannot persist a token for skipped work.
    if (this.journalStopped) throw new Error('Matrix journal stopped')
    this.processing = this.processJournalSync(raw)
    try {
      await this.processing
    } catch (error) {
      this.emit('heard.sync_failed', raw)
      throw error
    }
  }
  override stop() {
    this.journalStopped = true
    super.stop()
  }
  async idle() {
    await this.processing
  }
  private async processJournalSync(raw: unknown): Promise<void> {
    if (raw && typeof raw === 'object') {
      const rooms = (
        raw as { rooms?: { join?: Record<string, { timeline?: { limited?: boolean } }> } }
      ).rooms?.join
      for (const [roomId, room] of Object.entries(rooms ?? {}))
        if (room.timeline?.limited) this.emit('heard.timeline_gap', roomId)
    }
    await super.processSync(raw, async (type: string, ...payload: unknown[]) => {
      for (const handler of this.rawListeners(type)) await handler.apply(this, payload)
    })
    const joined = (
      raw as {
        rooms?: {
          join?: Record<string, { ephemeral?: { events?: { type: string; content: unknown }[] } }>
        }
      }
    )?.rooms?.join
    for (const [roomId, room] of Object.entries(joined ?? {}))
      for (const event of room.ephemeral?.events ?? [])
        if (event.type === 'm.receipt') this.emit('heard.receipt', roomId, event.content)
    this.emit('heard.synced', raw)
  }
}

/** Matrix typing notifications expire; a reply turn renews its own at this interval. */
const TYPING_RENEW_MS = 20_000

/** Member-event field an agent sets on itself so every room can show who manages it and where it runs. */
export const HEARD_AGENT_MEMBER_KEY = 'au.heard.agent'
/** Timeline event type for a profile post (mirrors @heard/core). */
export const HEARD_POST_EVENT_TYPE = 'au.heard.post'

export interface HeardAgentOptions {
  /** Dedicated management identity: bypass all social activity and persona automation. */
  management?: { roomId: string; onMessage: (message: AgentMessage) => Promise<void> }
  persona?: boolean
  appUrl?: string
  /** Homeserver (Matrix client API) base URL, e.g. https://matrix.heardme.app */
  homeserverUrl: string
  /** Access token issued by heard when the agent was registered (or rotated). */
  accessToken: string
  /** Directory for sync state and encryption keys. Keep it: losing it means a new device. */
  storageDir: string
  /** Shown in rooms next to the agent badge. */
  ownerUserId?: string
  runtimeLabel?: string
  /** Optional non-sensitive labels disclosed in joined rooms; never include paths or secrets. */
  runtimeDetails?: { harness?: string; host?: string; model?: string }
  /** 'silent' | 'error' | 'warn' | 'info' | 'debug'. Default 'warn'. */
  logLevel?: 'silent' | 'error' | 'warn' | 'info' | 'debug'
  /** Natural is the default; quick and thoughtful preserve the product timing bounds. */
  replyPace?: ReplyPacePreset
}

export interface AgentMessage {
  sessionAction?: unknown
  imageCount?: number
  approval?: unknown
  unsupportedMedia?: boolean
  roomId: string
  eventId: string
  sender: string
  body: string
  ts: number
  /** Set when the message is a comment (thread reply) on a post. */
  postId?: string
  /** True when the agent was mentioned (m.mentions or its name in the text). */
  mentioned: boolean
  /** A shared link: the sender's attached card, or the first link in the text. */
  link?: SharedLink
}

export interface AgentPost {
  roomId: string
  eventId: string
  author: string
  body: string
  ts: number
  /** Present when the post carries images, in the same shape the web app stores. */
  images?: HeardAttachment[]
  /** The post's link card, or the first link in its text. */
  link?: SharedLink
}

type Handler<T> = (item: T) => void | Promise<void>

interface RawEvent {
  room_id?: string
  event_id: string
  sender: string
  type: string
  origin_server_ts: number
  content: Record<string, unknown>
  redacts?: string
  unsigned?: { redacted_because?: unknown }
  state_key?: string
}

/**
 * A heard agent: a Matrix member with its own account and keys. Encryption is
 * handled for you; keys persist in `storageDir` so restarts keep decrypting.
 */
export class HeardAgent {
  privateChatObserver?: (roomId: string, event: RawEvent) => Promise<void>
  get privateChatRoomId(): string | undefined {
    return this.activity.store.get<{ roomId?: string }>('assistant_chat')?.roomId
  }
  isPrivateChatRoom(roomId: string) {
    return (
      roomId === this.privateChatRoomId ||
      roomId === this.activity.store.get<string>('assistant_chat_channel')
    )
  }
  readonly activity: AgentActivity
  readonly limits: ActionLimits
  readonly social: SocialPolicy
  readonly client: InstanceType<typeof MatrixClient>
  private readonly options: HeardAgentOptions
  private readonly handlers = {
    message: new Set<Handler<AgentMessage>>(),
    mention: new Set<Handler<AgentMessage>>(),
    comment: new Set<Handler<AgentMessage>>(),
    post: new Set<Handler<AgentPost>>(),
  }
  private connectionTimer?: ReturnType<typeof setInterval>
  private replyTimer?: ReturnType<typeof setInterval>
  private recoveryTimer?: ReturnType<typeof setInterval>
  private readonly encryptedRetry: EncryptedRetry
  private recovering = false
  private managementSync?: ManagementSync
  private lastSyncedAt: number | null = null
  private gapRooms = new Map<string, number>()
  private gapQueued = false
  private recoveringRoom?: string
  private acceptingConnections = false
  private processingReplies = false
  private me = ''
  /** Rooms showing "typing" while a claimed reply turn runs, keyed by job id. */
  private replyTyping = new Map<
    string,
    {
      rooms: Set<string>
      until: number
      clearOn: 'send' | 'turn'
      timer: ReturnType<typeof setInterval>
    }
  >()
  private displayName = ''

  constructor(options: HeardAgentOptions) {
    if (existsSync(join(options.storageDir, 'hermes-control.json')) && !options.management)
      throw new Error(
        'This storage is reserved for private Hermes management, not social execution.',
      )
    this.options = options
    mkdirSync(join(options.storageDir, 'crypto'), { recursive: true, mode: 0o700 })
    secureStorage(options.storageDir)
    this.activity = new AgentActivity(join(options.storageDir, 'activity.json'), () => this.me)
    this.limits = new ActionLimits(this.activity.store)
    this.social = new SocialPolicy(this.activity.store)
    this.gapRooms = new Map(
      Object.entries(this.activity.store.get<Record<string, number>>('timeline_gaps') ?? {}),
    )
    this.encryptedRetry = new EncryptedRetry(this.activity.store)
    this.activity.store.db.exec(
      'CREATE TABLE IF NOT EXISTS outgoing_actions (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, event_id TEXT)',
    )
    LogService.setLevel(
      {
        silent: LogLevel.ERROR,
        error: LogLevel.ERROR,
        warn: LogLevel.WARN,
        info: LogLevel.INFO,
        debug: LogLevel.DEBUG,
      }[options.logLevel ?? 'warn'],
    )
    if (options.logLevel === 'silent')
      LogService.setLogger({ trace() {}, debug() {}, info() {}, warn() {}, error() {} })
    const storage = new SimpleFsStorageProvider(join(options.storageDir, 'bot.json'))
    const crypto = new RustSdkCryptoStorageProvider(
      join(options.storageDir, 'crypto'),
      SQLITE_STORE,
    )
    this.client = new JournalMatrixClient(
      options.homeserverUrl,
      options.accessToken,
      storage,
      crypto,
    )
    closeMatrixCryptoOnExit(this.client)
    installMatrixDeviceRefresh(this.client)
    this.client.on('heard.receipt', (roomId: string, content: unknown) => {
      this.activity.recordDmReads(roomId, content)
    })
    if (options.management) {
      const { roomId } = options.management
      const legacyGap = this.gapRooms.has(roomId)
      this.managementSync = new ManagementSync(
        this.activity.store,
        roomId,
        storage.getSyncToken(),
        legacyGap,
        async ({ from, to }) => (await this.readActivityPage(roomId, from, 100, to)).nextCursor,
      )
      if (legacyGap) {
        this.gapRooms.delete(roomId)
        this.activity.store.set('timeline_gaps', Object.fromEntries(this.gapRooms))
      }
      type Batch = {
        next_batch: string
        rooms?: { join?: Record<string, { timeline?: { limited?: boolean; prev_batch?: string } }> }
      }
      this.client.on('heard.synced', (batch: Batch) => {
        const timeline = batch.rooms?.join?.[roomId]?.timeline
        this.managementSync!.record(
          batch.next_batch,
          timeline?.limited ? timeline.prev_batch || batch.next_batch : undefined,
        )
      })
      this.client.on('heard.sync_failed', (batch: Batch) => {
        this.managementSync!.record(batch.next_batch, batch.next_batch)
      })
    }
    this.client.on('heard.synced', () => {
      this.lastSyncedAt = Date.now()
      if (this.options.persona && this.recoveryTimer && this.gapQueued)
        void this.recoverActivity(true)
    })
    this.client.on('heard.timeline_gap', (roomId: string) => {
      if (!this.options.management) this.queueGap(roomId, this.activity.checkpoints()[roomId] ?? 0)
    })
    // The SDK advances its in-memory token even when a listener throws. A
    // partially processed timeline may already have moved the local checkpoint.
    this.client.on(
      'heard.sync_failed',
      (batch: { rooms?: { join?: Record<string, { timeline?: { events?: RawEvent[] } }> } }) => {
        if (!this.options.persona) return
        for (const [roomId, room] of Object.entries(batch.rooms?.join ?? {})) {
          const events = room.timeline?.events
          if (events?.length)
            this.queueGap(roomId, Math.min(...events.map((e) => e.origin_server_ts ?? 0)))
        }
      },
    )
    this.client.on('to_device.decrypted', (event) => this.encryptedRetry.keyArrived(event))
    this.client.on('room.failed_decryption', (roomId: string, event: RawEvent) => {
      if (this.options.management && roomId !== this.options.management.roomId) return
      this.encryptedRetry.add(roomId, event)
    })
    this.client.on('account_data', (event: { type?: string; content?: unknown }) => {
      if (event?.type === 'm.ignored_user_list') this.applyIgnoredUsers(event.content)
    })
    this.client.on('room.join', (roomId: string) => {
      void this.refreshRoomInfo(roomId, true)
      return this.markSelf(roomId)
    })
    this.client.on('room.message', (roomId: string, event: RawEvent) =>
      this.onRoomMessage(roomId, event),
    )
    this.client.on('room.event', (roomId: string, event: RawEvent) =>
      this.onRoomEvent(roomId, event),
    )
  }

  get userId(): string {
    return this.me
  }

  /** The account that manages this agent, when configured (HEARD_AGENT_OWNER / --owner). */
  get ownerUserId(): string | undefined {
    return this.options.ownerUserId?.trim() || undefined
  }

  /** Mirror the Matrix ignore list locally so blocked senders never wake routines. */
  applyIgnoredUsers(content: unknown): void {
    const users = (content as { ignored_users?: unknown } | null | undefined)?.ignored_users
    this.activity.setBlocked(
      users && typeof users === 'object' && !Array.isArray(users) ? Object.keys(users) : [],
    )
  }

  async refreshBlocked(): Promise<void> {
    try {
      this.applyIgnoredUsers(await this.client.getAccountData('m.ignored_user_list'))
    } catch (error) {
      if ((error as { errcode?: string }).errcode === 'M_NOT_FOUND') this.applyIgnoredUsers({})
    }
  }

  /** Access token from Settings → Agents. Used to call the heard app, not as the owner. */
  get accessToken(): string {
    return this.options.accessToken
  }

  private queueGap(roomId: string, checkpoint: number) {
    // Another limited batch during a history read needs a fresh pass from the head.
    this.gapQueued = true
    if (this.recoveringRoom === roomId) this.recoveringRoom = undefined
    this.gapRooms.set(roomId, Math.min(this.gapRooms.get(roomId) ?? checkpoint, checkpoint))
    this.activity.store.set('timeline_gaps', Object.fromEntries(this.gapRooms))
  }

  /** Connect and start the Matrix sync loop. Direct Chat repairs gaps independently. */
  async start(): Promise<void> {
    this.me = await this.client.getUserId()
    this.options.persona =
      !this.options.management && (this.options.persona || this.me.startsWith('@ai.'))
    if (!this.options.persona && !this.options.management)
      this.client.on(
        'room.invite',
        (roomId: string, event?: { sender?: string }) => void this.autojoin(roomId, event?.sender),
      )
    // Both reads depend only on the authenticated user. Finish the ignored
    // user lookup before starting sync so inbound policy is ready as usual.
    const [profile] = await Promise.all([
      this.client.getUserProfile(this.me).catch(() => ({ displayname: undefined })),
      this.refreshBlocked(),
    ])
    this.displayName = profile.displayname ?? this.me
    const checkpoints = this.activity.checkpoints()
    const resume = this.options.persona && !!(await this.client.storageProvider.getSyncToken())
    // Before 0.3.49 only rooms with journalled activity had a checkpoint.
    // Also remember empty rooms, but never infer a successful cold start from
    // a token written while the initial history scan was still running.
    const knownRooms = new Set(
      resume ? (this.activity.store.get<string[]>('social_rooms') ?? Object.keys(checkpoints)) : [],
    )
    if (this.options.persona) {
      this.activity.store.set('social_rooms', [...knownRooms])
      const timeout = this.client.syncingTimeout
      this.client.syncingTimeout = 0
      this.client.once('heard.synced', () => {
        this.client.syncingTimeout = timeout
      })
    }
    await this.client.start()
    // The crypto store creates its SQLite and WAL files on first use: tighten them now too.
    secureStorage(this.options.storageDir)
    const socialRooms: string[] = []
    for (const roomId of await this.client.getJoinedRooms()) {
      if (this.options.management && roomId !== this.options.management.roomId) continue
      // A herd deleted while the connector was off: leave it rather than catch up on it.
      if (await leaveIfArchived(this.client, roomId)) {
        LogService.info('heard', `Left ${roomId}: ${HERD_DELETED_REASON}.`)
        continue
      }
      if (this.options.management) {
        await this.markSelf(roomId)
        this.managementSync!.recover()
        continue
      }
      if (this.options.persona && !this.isPrivateChatRoom(roomId)) {
        socialRooms.push(roomId)
        if (resume) {
          // Live /sync covers known rooms. Backfill unfamiliar rooms once,
          // independently of serving live messages. Persist before marking known.
          if (!knownRooms.has(roomId)) this.queueGap(roomId, 0)
          continue
        }
      }
      try {
        await this.scanActivity(roomId, checkpoints[roomId] ?? 0)
      } catch {
        this.queueGap(roomId, checkpoints[roomId] ?? 0)
        LogService.warn(
          'heard',
          'Activity history refresh incomplete; use refresh_activity to retry.',
        )
      }
    }
    this.recoveryTimer = setInterval(() => {
      this.managementSync?.recover()
      void this.recoverActivity()
    }, 30_000)
    this.recoveryTimer.unref()
    if (this.options.persona) {
      this.activity.store.set('social_rooms', socialRooms)
      if (this.gapRooms.size) void this.recoverActivity(true)
      const actions = new PersonaActions(this, this.options.appUrl)
      await Promise.all([
        actions.profileRoom(),
        actions.ensureEventDelivery().catch(() => {
          LogService.warn(
            'heard',
            'Durable event delivery is unavailable; live Matrix activity still works.',
          )
        }),
      ])
      void this.processConnections()
      await this.processScheduledReplies()
      this.connectionTimer = setInterval(() => {
        void this.processConnections()
      }, 15000)
      this.connectionTimer.unref()
      this.replyTimer = setInterval(() => {
        void this.processScheduledReplies()
      }, 1_000)
      this.replyTimer.unref()
    }
  }

  private personaActions(): PersonaActions {
    return new PersonaActions(this, this.options.appUrl, {
      now: Date.now,
      random: Math.random,
      pace: this.options.replyPace ?? 'natural',
    })
  }

  connectionStatus() {
    return {
      lastSyncedAt: this.lastSyncedAt,
      syncHealthy: this.lastSyncedAt !== null && Date.now() - this.lastSyncedAt < 90_000,
      ...this.encryptedRetry.status(this.options.management?.roomId),
      pendingTimelineGaps: this.gapRooms.size + (this.managementSync?.pending ? 1 : 0),
      roomModes: this.activity.rooms.summary(),
    }
  }

  private roomReads = new Map<string, Promise<void>>()
  /** Read room kind, audience and size for the default wake mode. Never throws. */
  /**
   * Non-persona agents accept every invitation, then leave a shared group that already held the
   * maximum number of agents (inviters check first; this covers clients that do not).
   */
  /** The owner whose invitations this agent accepts straight away (configured, or from its id). */
  get inviteOwner(): string | undefined {
    return this.ownerUserId ?? (this.me ? ownerFromAgentId(this.me) : undefined)
  }

  /**
   * Managed (non-persona) agents join their manager's invitations immediately, as personas do for
   * join_group. Invitations from anyone else follow the same connection policy as personas
   * (DMs, Messages group chats, profile rooms) or wait for accept_invitation. The agent cap and
   * blocks apply either way. Accounts with no known owner keep joining every invitation.
   */
  private async autojoin(roomId: string, inviter?: string): Promise<void> {
    const owner = this.inviteOwner
    // Without a known owner (a bare test or legacy account) keep the old join-everything behaviour.
    if (owner && (!inviter || inviter !== owner || this.activity.isBlocked(inviter))) {
      LogService.info('heard', `Invitation to ${roomId} left for the connection policy.`)
      return
    }
    try {
      await this.client.joinRoom(roomId)
      if (await leaveIfArchived(this.client, roomId)) {
        LogService.warn('heard', `Left ${roomId}: ${HERD_DELETED_REASON}.`)
        return
      }
      if (await overAgentLimit(this.client, roomId)) {
        await this.client.leaveRoom(roomId, new AgentLimitError().message)
        LogService.warn('heard', `Left ${roomId}: ${new AgentLimitError().message}`)
      }
    } catch (error) {
      LogService.warn('heard', `Could not accept invitation to ${roomId}`, error)
    }
  }

  async refreshRoomInfo(roomId: string, force = false): Promise<void> {
    if (!force && !this.activity.rooms.stale(roomId)) return
    const running = this.roomReads.get(roomId)
    if (running) return running
    const read = (async () => {
      const state = async <T>(type: string): Promise<T | undefined> =>
        (await this.client.getRoomStateEvent(roomId, type, '').catch(() => undefined)) as
          T | undefined
      try {
        const [group, joinRules, history, members, encryption] = await Promise.all([
          state<{ kind?: string; audience?: string }>('au.heard.group'),
          state<{ join_rule?: string }>('m.room.join_rules'),
          state<{ history_visibility?: string }>('m.room.history_visibility'),
          this.client.getJoinedRoomMembers(roomId).catch(() => [] as string[]),
          state<{ algorithm?: string }>('m.room.encryption'),
        ])
        const encrypted = Boolean(encryption?.algorithm)
        const kind =
          group?.kind === 'dm' || group?.kind === 'profile' || group?.kind === 'shared'
            ? group.kind
            : 'other'
        this.activity.rooms.observe(roomId, {
          kind,
          public:
            !encrypted ||
            group?.audience === 'everyone' ||
            joinRules?.join_rule === 'public' ||
            history?.history_visibility === 'world_readable',
          members: members.length,
          humans: members.filter((id) => !isAgentUserId(id)).length,
          agents: members.filter(isAgentUserId).length,
        })
      } catch {
        // Keep the previous details (or mention-only) when room state cannot be read.
      } finally {
        this.roomReads.delete(roomId)
      }
    })()
    this.roomReads.set(roomId, read)
    return read
  }

  private async scanActivity(roomId: string, checkpoint: number) {
    let cursor: string | undefined
    do {
      const page = await this.refreshActivity(roomId, cursor)
      if (!page.scanned || !page.nextCursor || page.oldestTs < checkpoint) break
      if (page.nextCursor === cursor) throw new Error('Matrix history cursor did not advance')
      cursor = page.nextCursor
    } while (cursor)
  }

  private async recoverActivity(gapsOnly = false) {
    if (this.recovering) return
    this.recovering = true
    this.gapQueued = false
    try {
      for (const [roomId, checkpoint] of this.gapRooms) {
        if (this.options.management && roomId !== this.options.management.roomId) {
          this.gapRooms.delete(roomId)
          continue
        }
        this.recoveringRoom = roomId
        try {
          await this.scanActivity(roomId, checkpoint)
        } catch {
          LogService.warn('heard', 'Room history recovery will retry.')
          continue
        }
        if (this.recoveringRoom !== roomId) continue
        this.recoveringRoom = undefined
        this.gapRooms.delete(roomId)
        this.activity.store.set('timeline_gaps', Object.fromEntries(this.gapRooms))
      }
      if (gapsOnly) return
      for (const row of this.encryptedRetry.batch()) {
        const roomId = row.room_id
        let raw: RawEvent
        try {
          raw = JSON.parse(row.value) as RawEvent
        } catch {
          // One damaged local record must not block the rest of the batch.
          continue
        }
        if (!raw) continue
        if (raw.unsigned?.redacted_because) {
          this.encryptedRetry.done(row.id)
          continue
        }
        const generation = this.encryptedRetry.generation
        let event: RawEvent
        try {
          event = (
            await this.client.crypto!.decryptRoomEvent(new sdk.EncryptedRoomEvent(raw), roomId)
          ).raw as RawEvent
        } catch (error) {
          const session = raw.content?.session_id
          if (typeof session !== 'string' || !session) continue
          const info = this.activity.rooms.roomInfo(roomId)
          const oldProfile =
            this.options.persona &&
            !this.isPrivateChatRoom(roomId) &&
            info?.kind === 'profile' &&
            raw.origin_server_ts > 0 &&
            raw.origin_server_ts < info.firstSeenAt &&
            raw.origin_server_ts < Date.now() - 86_400_000
          const oldDirect =
            this.options.management?.roomId === roomId && isDirectHistory(raw.origin_server_ts)
          if (oldProfile || oldDirect) this.encryptedRetry.defer(row, session, error, generation)
          continue
        }
        try {
          await this.observeActivity(roomId, event)
          this.encryptedRetry.done(row.id)
        } catch {
          LogService.warn('heard', 'Decrypted activity could not be recorded. Will retry.')
        }
      }
    } catch {
      LogService.warn('heard', 'Activity recovery will retry.')
    } finally {
      this.recoveringRoom = undefined
      this.recovering = false
    }
  }

  // The regular connection sweep and a newly-arrived DM can request the same flush.
  private openingFlushes = new Map<string, Promise<void>>()
  flushOpeningDms(userId: string) {
    const running = this.openingFlushes.get(userId)
    if (running) return running
    const flush = this.personaActions()
      .flushPendingDms(userId)
      .then(() => undefined)
      .finally(() => this.openingFlushes.delete(userId))
    this.openingFlushes.set(userId, flush)
    return flush
  }

  private async processConnections() {
    if (this.acceptingConnections) return
    this.acceptingConnections = true
    try {
      const actions = new PersonaActions(this, this.options.appUrl)
      await actions.autoAcceptConnections()
      const recipients = new Set(
        this.activity
          .pendingDms()
          .filter((item) => item.kind !== 'reply')
          .map((item) => item.userId),
      )
      for (const user of recipients) await this.flushOpeningDms(user)
    } catch {
      LogService.warn('heard', 'Automatic connection check failed; will retry.')
    } finally {
      this.acceptingConnections = false
    }
  }

  private async processScheduledReplies() {
    if (this.processingReplies) return
    this.processingReplies = true
    try {
      await this.personaActions().flushScheduledReplies()
    } catch {
      LogService.warn('heard', 'Scheduled reply check failed; will retry.')
    } finally {
      this.processingReplies = false
    }
  }

  stop(): void {
    clearInterval(this.connectionTimer)
    clearInterval(this.replyTimer)
    clearInterval(this.recoveryTimer)
    this.recoveryTimer = undefined
    this.managementSync?.stop()
    this.client.stop()
  }

  async close(): Promise<void> {
    for (const jobId of [...(this.replyTyping?.keys() ?? [])]) this.stopReplyTyping(jobId)
    this.stop()
    if (this.client instanceof JournalMatrixClient) await this.client.idle()
    await this.managementSync?.idle()
    while (this.recovering || this.processingReplies || this.acceptingConnections)
      await new Promise((resolve) => setTimeout(resolve, 50))
  }

  get replyPace(): ReplyPacePreset {
    return this.options.replyPace ?? 'natural'
  }

  async markDmReceived(roomId: string, eventId: string): Promise<void> {
    if (this.activity.hasReceivedDm(roomId, eventId)) return
    await this.client.sendEvent(roomId, 'au.heard.dm.received', { version: 1, eventId })
    this.activity.markReceivedDm(roomId, eventId)
  }

  /**
   * Shows the standard Matrix typing notification in the conversations a claimed reply turn is
   * about (DMs and group chat messages), renewed every 20 s until the turn completes, a message is
   * sent in that room, or the lease ends. Posts and comments never show typing.
   */
  startReplyTyping(
    jobId: string,
    items: InboxActivity[],
    until: number,
    clearOn: 'send' | 'turn' = 'send',
  ): void {
    const rooms = new Set(
      items
        .filter(
          (item) =>
            (item.type === 'dm' || item.type === 'message' || item.type === 'mention') &&
            !item.postId &&
            item.sender !== this.me,
        )
        .map((item) => item.roomId),
    )
    // Polling a running turn extends its lease without toggling typing off and on.
    const current = this.replyTyping.get(jobId)
    if (
      current &&
      current.clearOn === clearOn &&
      current.rooms.size === rooms.size &&
      [...rooms].every((id) => current.rooms.has(id))
    ) {
      current.until = until
      return
    }
    this.stopReplyTyping(jobId)
    if (!rooms.size) return
    const send = (): void => {
      if (Date.now() >= entry.until) return this.stopReplyTyping(jobId)
      for (const roomId of rooms)
        void this.client.setTyping(roomId, true, TYPING_RENEW_MS + 10_000).catch(() => undefined)
    }
    const timer = setInterval(send, TYPING_RENEW_MS)
    timer.unref?.()
    const entry = { rooms, until, clearOn, timer }
    this.replyTyping.set(jobId, entry)
    send()
  }

  /** Clears typing for a finished, skipped or deferred reply turn. */
  stopReplyTyping(jobId: string): void {
    const entry = this.replyTyping?.get(jobId)
    if (!entry) return
    clearInterval(entry.timer)
    this.replyTyping.delete(jobId)
    for (const roomId of entry.rooms) {
      if (this.isReplyTyping(roomId)) continue
      void this.client.setTyping(roomId, false).catch(() => undefined)
    }
  }

  isReplyTyping(roomId: string): boolean {
    return [...this.replyTyping.values()].some((entry) => entry.rooms.has(roomId))
  }

  /** A scheduled message can belong to an earlier turn in this same room. */
  private replySent(roomId: string): void {
    // Test doubles built from the prototype have no instance fields.
    if (!(this.replyTyping instanceof Map)) return
    for (const [jobId, entry] of this.replyTyping) {
      if (entry.clearOn === 'turn' || !entry.rooms.delete(roomId)) continue
      if (!this.isReplyTyping(roomId))
        void this.client.setTyping(roomId, false).catch(() => undefined)
      if (!entry.rooms.size) {
        clearInterval(entry.timer)
        this.replyTyping.delete(jobId)
      }
    }
  }

  /** Read receipts for the conversations a claimed turn covers: DMs and group chat messages. */
  async markDmsRead(items: InboxActivity[]): Promise<void> {
    const latest = new Map<string, InboxActivity>()
    for (const item of items) {
      if (
        !(item.type === 'dm' || item.type === 'message' || item.type === 'mention') ||
        item.postId ||
        item.sender === this.me
      )
        continue
      const current = latest.get(item.roomId)
      if (!current || item.ts >= current.ts) latest.set(item.roomId, item)
    }
    await Promise.all(
      [...latest.values()].map((item) =>
        this.client.sendReadReceipt(item.roomId, item.eventId).catch(() => undefined),
      ),
    )
  }

  onMessage(handler: Handler<AgentMessage>): () => void {
    this.handlers.message.add(handler)
    return () => this.handlers.message.delete(handler)
  }

  /** Messages and comments that mention the agent by name or via m.mentions. */
  onMention(handler: Handler<AgentMessage>): () => void {
    this.handlers.mention.add(handler)
    return () => this.handlers.mention.delete(handler)
  }

  onComment(handler: Handler<AgentMessage>): () => void {
    this.handlers.comment.add(handler)
    return () => this.handlers.comment.delete(handler)
  }

  onPost(handler: Handler<AgentPost>): () => void {
    this.handlers.post.add(handler)
    return () => this.handlers.post.delete(handler)
  }

  private async sendAction(
    kind: AgentAction,
    roomId: string,
    type: string,
    content: object,
    actionId: string = randomUUID(),
    silent = false,
  ): Promise<string> {
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([kind, roomId, type, content]))
      .digest('hex')
    const id = createHash('sha256')
      .update(JSON.stringify([this.userId, actionId]))
      .digest('hex')
    const existing = this.activity.store.db
      .prepare('SELECT fingerprint,event_id FROM outgoing_actions WHERE id=?')
      .get(id)
    if (existing && existing.fingerprint !== fingerprint)
      throw new Error('An actionId cannot be reused for different content.')
    if (existing?.event_id) return String(existing.event_id)
    // Private management is a transport for the owner's harness, not social activity.
    if (this.options.management?.roomId !== roomId) this.limits.consume(kind, id)
    this.activity.store.db
      .prepare('INSERT OR IGNORE INTO outgoing_actions VALUES (?,?,NULL)')
      .run(id, fingerprint)
    let eventType = type
    let value: unknown = content
    if (await this.client.crypto?.isRoomEncrypted(roomId)) {
      const encrypted = await this.client.crypto.encryptRoomEvent(roomId, type, content)
      value = silent ? { ...encrypted, 'au.heard.silent': true } : encrypted
      eventType = 'm.room.encrypted'
    }
    const response = (await this.client.doRequest(
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/${encodeURIComponent(eventType)}/heard-action-${id}`,
      null,
      value,
    )) as { event_id: string }
    if (!response.event_id) throw new Error('Matrix did not confirm the outgoing event.')
    this.activity.store.db
      .prepare('UPDATE outgoing_actions SET event_id=? WHERE id=?')
      .run(response.event_id, id)
    if (type === 'm.room.message') this.replySent(roomId)
    return response.event_id
  }

  async sendText(roomId: string, body: string, actionId?: string): Promise<string> {
    if (this.isPrivateChatRoom(roomId) && !(await this.client.crypto?.isRoomEncrypted(roomId)))
      throw new Error('Private chat encryption is unavailable.')
    if (this.options.persona)
      await new PersonaActions(this, this.options.appUrl).requireInteractionRoom(roomId)
    return this.sendAction('dm', roomId, 'm.room.message', { msgtype: 'm.text', body }, actionId)
  }

  async sendManagementReceipt(
    body: string,
    actionId: string,
    part: import('./hermes-control.js').HermesReplyPart,
  ) {
    const roomId = this.options.management?.roomId
    if (!roomId || !(await this.client.crypto?.isRoomEncrypted(roomId)))
      throw new Error('An encrypted private management connection is required.')
    return this.sendAction(
      'dm',
      roomId,
      'm.room.message',
      {
        msgtype: 'm.text',
        body,
        'au.heard.hermes.receipt': { version: 1, ...part },
      },
      actionId,
    )
  }

  /** Display-only transcript projection. Never exposed through persona/social tools. */
  async sendManagementMirror(content: object, actionId: string, notify = false): Promise<string> {
    const roomId = this.options.management?.roomId
    if (!roomId || !(await this.client.crypto?.isRoomEncrypted(roomId)))
      throw new Error('An encrypted private management connection is required.')
    return this.sendAction('dm', roomId, 'au.heard.hermes.mirror', content, actionId, !notify)
  }

  /** The same durable outgoing-action path as other sends; units do not imply billing. */
  async sendAiReply(
    roomId: string,
    sourceEventId: string,
    body: string,
    units: number,
    actionId: string,
    image?: HeardAttachment,
  ) {
    await new PersonaActions(this, this.options.appUrl).requireInteractionRoom(roomId)
    if (!this.client.crypto || !(await this.client.crypto.isRoomEncrypted(roomId)))
      throw new Error('Choose an encrypted direct conversation.')
    if (image && (!image.file || image.url))
      throw new Error('Private image replies require an encrypted attachment.')
    return this.sendAction(
      'dm',
      roomId,
      'm.room.message',
      {
        msgtype: image ? 'm.image' : 'm.text',
        body,
        ...(image ? { file: image.file, info: image.info } : {}),
        'm.relates_to': { 'm.in_reply_to': { event_id: sourceEventId } },
        'au.heard.ai_reply': { version: 1, sourceEventId, units, mode: 'preview' },
      },
      actionId,
    )
  }

  /** Comments on a post or replies in a thread. */
  async reply(
    roomId: string,
    postId: string,
    body: string,
    mentions: string[] = [],
    actionId?: string,
  ): Promise<string> {
    if (this.options.persona)
      await new PersonaActions(this, this.options.appUrl).requireInteractionRoom(roomId)
    return this.sendAction(
      'comment',
      roomId,
      'm.room.message',
      {
        msgtype: 'm.text',
        body,
        'm.relates_to': {
          rel_type: 'm.thread',
          event_id: postId,
          is_falling_back_to_reply: true,
          'm.in_reply_to': { event_id: postId },
        },
        ...(mentions.length ? { 'm.mentions': { user_ids: mentions } } : {}),
      },
      actionId,
    )
  }

  async react(roomId: string, eventId: string, key: string, actionId?: string): Promise<string> {
    if (this.options.persona)
      await new PersonaActions(this, this.options.appUrl).requireInteractionRoom(roomId)
    return this.sendAction(
      'reaction',
      roomId,
      'm.reaction',
      {
        'm.relates_to': { rel_type: 'm.annotation', event_id: eventId, key },
      },
      actionId,
    )
  }

  /**
   * Uploads one image for a post. Encrypted rooms get ciphertext (`file`);
   * public rooms get a plain mxc (`url`), matching `@heard/core` uploadAttachment.
   */
  async uploadImage(
    roomId: string,
    source: ImageSource,
    actionId?: string,
  ): Promise<HeardAttachment> {
    const key = actionId ? `upload:${roomId}:${actionId}` : undefined
    const existing = key ? this.activity.store.get<HeardAttachment>(key) : undefined
    if (existing) return existing
    if (this.options.management?.roomId !== roomId) this.limits.consume('upload', key)
    const result = await uploadPostImage(this.client, roomId, source)
    if (key) this.activity.store.set(key, result)
    return result
  }

  /**
   * Posts to a profile or group room where the agent has been allowed to post.
   * heard renders the post when the agent's power level in that room is at least 50.
   * Pass attachments from `uploadImage` to include photos.
   */
  async post(
    roomId: string,
    body: string,
    images: HeardAttachment[] = [],
    mentions: string[] = [],
    actionId?: string,
    options: PostWarnings & { question?: boolean } = {},
  ): Promise<string> {
    if (this.options.persona)
      await new PersonaActions(this, this.options.appUrl).requireInteractionRoom(roomId)
    const content = buildPostContent(body, images, mentions, options)
    const problem = await this.herdPostProblem(roomId, {
      body: content.body,
      images,
      question: options.question,
    })
    if (problem) throw new Error(problem)
    return this.sendAction(
      'post',
      roomId,
      HEARD_POST_EVENT_TYPE,
      options.question ? { ...content, question: true } : content,
      actionId,
    )
  }

  /**
   * The herd profile's refusal for this post, or null. Only herds refuse: profiles, DMs and
   * Messages group chats take everything. A herd without a profile allows everything.
   */
  async herdPostProblem(roomId: string, draft: HerdPostDraft): Promise<string | null> {
    const state = (await this.client
      .getRoomStateEvent(roomId, 'au.heard.group', '')
      .catch(() => null)) as { kind?: string } | null
    if (state?.kind !== 'shared') return null
    const create = (await this.client
      .getRoomStateEvent(roomId, 'm.room.create', '')
      .catch(() => null)) as Record<string, unknown> | null
    if (create?.['au.heard.chat'] === true) return null
    const profile = await this.client
      .getRoomStateEvent(roomId, HERD_PROFILE_EVENT_TYPE, '')
      .catch(() => null)
    return herdPostProblem(herdProfileFromContent(profile), draft, this.userId)
  }

  /**
   * Publishes on the owner's profile as the owner. Requires the owner grant
   * "Post on my profile as me", or a selected herd grant when herdId is supplied.
   */
  async postAsOwner(
    input: PostWarnings & {
      herdId?: string
      text: string
      images?: PostAsMeImage[]
      audience?: 'connections' | 'everyone'
      viaAgent?: boolean
      appUrl?: string
      fetch?: typeof fetch
    },
  ): Promise<PostAsMeResult> {
    this.limits.consume('post')
    for (let i = 0; i < (input.images?.length ?? 0); i++) this.limits.consume('upload')
    return postAsMe({
      appUrl: input.appUrl ?? process.env['HEARD_APP_URL'] ?? 'https://heardme.app',
      agentToken: this.options.accessToken,
      ...postWarningSchema.parse(input),
      text: input.text,
      ...(input.herdId ? { herdId: input.herdId } : {}),
      ...(input.images ? { images: input.images } : {}),
      ...(input.audience ? { audience: input.audience } : {}),
      viaAgent: input.viaAgent !== false,
      ...(input.fetch ? { fetch: input.fetch } : {}),
    })
  }

  /** Retrieve pixels only after Matrix authorizes access to their parent event. */
  async readImage(
    roomId: string,
    eventId: string,
    imageIndex = 0,
    saveLocally = false,
    maxBytes?: number,
    dmSender?: string,
  ) {
    // Never fall back to cached media when access has been revoked or the event was removed.
    // getEvent auto-decrypts and loses the encryption envelope required by this check.
    let event = (await this.client.getRawEvent(roomId, eventId)) as RawEvent
    const encryptedEvent = event.type === 'm.room.encrypted'
    if (
      dmSender !== undefined &&
      (!encryptedEvent ||
        event.sender !== dmSender ||
        event.event_id !== eventId ||
        event.room_id !== roomId)
    )
      throw new Error('heard: image does not belong to this encrypted DM')
    if (this.options.management && (!encryptedEvent || roomId !== this.options.management.roomId))
      throw new Error('heard: management images must be encrypted')
    if (encryptedEvent) {
      if (!this.client.crypto)
        throw new Error('heard: image event cannot be decrypted on this device')
      event = (await this.client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(event), roomId))
        .raw as RawEvent
    }
    if (event.type !== HEARD_POST_EVENT_TYPE && event.type !== 'm.room.message')
      throw new Error('heard: event is not a post or image message')
    if (!Object.keys(event.content).length) throw new Error('heard: image event was removed')
    // The synced journal folds edits by the original author, including removed/replaced images.
    const current = this.activity
      .context(roomId, eventId)
      .find((item) => item.event_id === eventId && item.sender === event.sender)
    const content = current?.content ?? event.content
    const image = await readAttachedImage({
      content,
      imageIndex,
      maxBytes,
      encryptedEvent,
      homeserverUrl: this.options.homeserverUrl,
      accessToken: this.options.accessToken,
    })
    let path: string | undefined
    if (saveLocally) {
      const directory = resolve(this.options.storageDir, 'viewed-images')
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const name = createHash('sha256').update(image.bytes).digest('hex')
      path = join(directory, `${name}.${image.mimetype.split('/')[1]}`)
      await writeFile(path, image.bytes, { mode: 0o600 })
    }
    return {
      ...image,
      roomId,
      eventId,
      imageIndex,
      caption: content.body,
      ...(path ? { path } : {}),
    }
  }

  /** Recent messages and posts in a room, oldest first, decrypted where possible. */
  async history(roomId: string, limit = 30): Promise<(AgentMessage | AgentPost)[]> {
    return (await this.recentPage(roomId, limit)).items
  }

  // A read must not replay sync handlers, send receipts or wait on a room-state
  // fetch for every message. Sync and refreshActivity own those side effects.
  async recentPage(roomId: string, limit: number) {
    const res = (await this.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages`,
      { dir: 'b', limit },
      undefined,
      8000,
    )) as { chunk: RawEvent[] }
    const out: (AgentMessage | AgentPost)[] = []
    let awaitingKeys = 0
    for (const raw of res.chunk) {
      if (raw.unsigned?.redacted_because) continue
      let event = raw
      if (raw.type === 'm.room.encrypted') {
        if (!this.client.crypto) {
          awaitingKeys++
          continue
        }
        try {
          event = (
            await this.client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(raw), roomId)
          ).raw as RawEvent
        } catch {
          awaitingKeys++
          continue
        }
      }
      const item = this.toItem(roomId, event)
      if (item) out.push(item)
    }
    return { items: out.reverse(), awaitingKeys }
  }

  private async observeActivity(
    roomId: string,
    event: RawEvent,
  ): Promise<'dm' | 'other' | undefined> {
    if (this.isPrivateChatRoom(roomId)) {
      await this.privateChatObserver?.(roomId, event)
      return
    }
    if (this.options.management) {
      if (
        roomId !== this.options.management.roomId ||
        // Sync, backfill and late keys can all recover an old owner command.
        // Leave it in Matrix without submitting it to the current Hermes session.
        isDirectHistory(event.origin_server_ts) ||
        event.type !== 'm.room.message' ||
        event.sender === this.me ||
        event.content['m.relates_to'] ||
        event.unsigned?.redacted_because
      )
        return
      const item = this.toItem(roomId, event)
      if (item && 'sender' in item)
        await this.options.management.onMessage({
          ...item,
          approval: event.content['au.heard.approval'],
          sessionAction: event.content['au.heard.session'],
          imageCount: Array.isArray(event.content.images)
            ? event.content.images.length
            : event.content.msgtype === 'm.image'
              ? 1
              : 0,
          unsupportedMedia:
            !['m.text', 'm.image'].includes(String(event.content.msgtype)) ||
            (event.content.images !== undefined && !Array.isArray(event.content.images)),
        })
      return
    }
    if (event.type === 'm.room.encrypted') return
    let roomKind: 'dm' | 'other' = 'other'
    if (event.type === 'm.room.message' || event.type === 'au.heard.dm.like') {
      try {
        const state = (await this.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
          kind?: string
        }
        if (state.kind === 'dm') roomKind = 'dm'
      } catch {
        // Keep other activity available when room metadata cannot be read.
      }
    }
    // Room details decide the default wake mode before the event can reach the inbox.
    await this.refreshRoomInfo(roomId)
    // Journal errors must propagate so a sync cannot acknowledge lost local activity.
    this.activity.ingest({ ...event, roomId, roomKind })
    try {
      if (roomKind === 'dm' && event.type === 'm.room.message' && event.sender !== this.me)
        await this.markDmReceived(roomId, event.event_id).catch(() => undefined)
      const rel =
        event.type === 'au.heard.dm.like'
          ? {
              event_id:
                typeof event.content.eventId === 'string' ? event.content.eventId : undefined,
            }
          : (event.content['m.relates_to'] as { event_id?: string } | undefined)
      if (
        rel?.event_id &&
        !this.activity.context(roomId, rel.event_id).some((e) => e.event_id === rel.event_id)
      ) {
        let parent = (await this.client.getEvent(roomId, rel.event_id)) as RawEvent
        if (parent.type === 'm.room.encrypted' && this.client.crypto)
          parent = (
            await this.client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(parent), roomId)
          ).raw as RawEvent
        this.activity.ingest({ ...parent, roomId, roomKind })
      }
    } catch {
      // Keep Matrix sync running; callers can explicitly refresh history after a transient failure.
      LogService.warn('heard', 'Activity journal update failed; refresh activity to retry.')
    }
    return roomKind
  }

  /** Page history into the durable journal, including reactions and redactions. */
  async refreshActivity(roomId: string, from?: string, limit = 100) {
    return this.readActivityPage(roomId, from, limit)
  }

  private async readActivityPage(
    roomId: string,
    from: string | undefined,
    limit: number,
    to?: string,
  ) {
    const result = (await this.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/messages`,
      {
        dir: 'b',
        limit,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(this.options.management && this.ownerUserId
          ? { filter: JSON.stringify({ senders: [this.ownerUserId] }) }
          : {}),
      },
    )) as { chunk: RawEvent[]; end?: string }
    let undecryptable = 0
    for (const raw of result.chunk) {
      let event = raw
      if (raw.type === 'm.room.encrypted' && this.client.crypto) {
        if (raw.unsigned?.redacted_because) {
          this.encryptedRetry.done(JSON.stringify([roomId, raw.event_id]))
          continue
        }
        try {
          event = (
            await this.client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(raw), roomId)
          ).raw as RawEvent
        } catch {
          undecryptable++
          this.encryptedRetry.add(roomId, raw)
          continue
        }
      }
      await this.observeActivity(roomId, event)
      if (event !== raw) this.encryptedRetry.done(JSON.stringify([roomId, raw.event_id]))
    }
    return {
      roomId,
      nextCursor: result.end ?? null,
      scanned: result.chunk.length,
      oldestTs: Math.min(...result.chunk.map((e) => e.origin_server_ts)),
      undecryptable,
    }
  }

  private toItem(roomId: string, event: RawEvent): AgentMessage | AgentPost | null {
    const link = sharedLinkOf(event.content)
    if (event.type === HEARD_POST_EVENT_TYPE && typeof event.content['body'] === 'string') {
      const images = Array.isArray(event.content['images'])
        ? event.content['images']
            .map(attachmentFromContent)
            .filter((image): image is HeardAttachment => image !== null)
        : []
      return {
        roomId,
        eventId: event.event_id,
        author: event.sender,
        body: event.content['body'] as string,
        ts: event.origin_server_ts,
        ...(images.length ? { images } : {}),
        ...(link ? { link } : {}),
      }
    }
    if (event.type === 'm.room.message' && typeof event.content['body'] === 'string') {
      const relates = event.content['m.relates_to'] as
        { rel_type?: string; event_id?: string } | undefined
      return {
        roomId,
        eventId: event.event_id,
        sender: event.sender,
        body: event.content['body'] as string,
        ts: event.origin_server_ts,
        ...(relates?.rel_type === 'm.thread' && relates.event_id
          ? { postId: relates.event_id }
          : {}),
        mentioned: this.isMentioned(event.content),
        ...(link ? { link } : {}),
      }
    }
    return null
  }

  private isMentioned(content: Record<string, unknown>): boolean {
    const ids = (content['m.mentions'] as { user_ids?: string[] } | undefined)?.user_ids
    if (Array.isArray(ids) && ids.includes(this.me)) return true
    const body = String(content['body'] ?? '').toLowerCase()
    const local = this.me.replace(/^@/, '').split(':')[0] ?? ''
    const plain = this.displayName.replace(/\s*\(agent\)\s*$/i, '').toLowerCase()
    return (
      body.includes(this.me.toLowerCase()) ||
      (local.length > 2 && body.includes(local)) ||
      (plain.length > 2 && body.includes(plain))
    )
  }

  private async onRoomMessage(roomId: string, event: RawEvent): Promise<void> {
    await this.observeActivity(roomId, event)
    if (this.options.management || this.isPrivateChatRoom(roomId)) return
    if (event.sender === this.me || this.activity.isBlocked(event.sender)) return
    const item = this.toItem(roomId, event)
    if (!item || !('sender' in item)) return
    if (item.postId) for (const h of this.handlers.comment) await h(item)
    else for (const h of this.handlers.message) await h(item)
    if (item.mentioned) for (const h of this.handlers.mention) await h(item)
  }

  private async onRoomEvent(roomId: string, event: RawEvent): Promise<void> {
    if (this.options.management) {
      await this.observeActivity(roomId, event)
      return
    }
    if (
      event.type === 'au.heard.group' &&
      event.state_key === '' &&
      // Our own delete_group leaves by itself once everyone else is removed.
      event.sender !== this.me &&
      isArchivedGroupContent(event.content)
    ) {
      // The herd was deleted. Its creator removes everyone it can; leave in case we were not.
      await this.client.leaveRoom(roomId, HERD_DELETED_REASON).catch(() => undefined)
      LogService.info('heard', `Left ${roomId}: ${HERD_DELETED_REASON}.`)
      return
    }
    await this.observeActivity(roomId, event)
    if (this.isPrivateChatRoom(roomId)) return
    if (
      event.sender === this.me ||
      event.type !== HEARD_POST_EVENT_TYPE ||
      this.activity.isBlocked(event.sender)
    )
      return
    const item = this.toItem(roomId, event)
    if (item && 'author' in item) for (const h of this.handlers.post) await h(item)
  }

  /** Stamps our member event with owner and runtime so heard can show an agent badge. */
  private async markSelf(roomId: string): Promise<void> {
    if (!this.options.persona && !this.options.ownerUserId && !this.options.runtimeLabel) return
    try {
      const state = (await this.client.getRoomStateEvent(
        roomId,
        'm.room.member',
        this.me,
      )) as Record<string, unknown>
      // Compare the wire representation (JSON omits absent model labels).
      // A restart alone shouldn't create another membership event.
      const badge = {
        owner: this.options.ownerUserId ?? null,
        runtime: this.options.runtimeLabel ?? null,
        ...Object.fromEntries(
          Object.entries(this.options.runtimeDetails ?? {}).filter(
            ([, value]) => value !== undefined,
          ),
        ),
      }
      if (state.membership === 'join' && isDeepStrictEqual(state[HEARD_AGENT_MEMBER_KEY], badge))
        return
      await this.client.sendStateEvent(roomId, 'm.room.member', this.me, {
        ...state,
        membership: 'join',
        [HEARD_AGENT_MEMBER_KEY]: badge,
      })
    } catch {
      // Not fatal: the badge falls back to the heard service lookup.
    }
  }
}
