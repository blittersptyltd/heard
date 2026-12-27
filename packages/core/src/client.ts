import { clearHistoryCache, forgetHistoryCache } from './history-cache.js'
import {
  PendingEventOrdering,
  ClientEvent,
  EventType,
  IndexedDBStore,
  MemoryStore,
  MatrixEventEvent,
  MsgType,
  Preset,
  RoomEvent,
  RoomStateEvent,
  SyncState,
  Visibility,
  createClient,
  type MatrixClient,
  type MatrixEvent,
  type Room,
} from 'matrix-js-sdk'
import { MEGOLM_ALGORITHM } from './constants.js'
import { createLogger, type LogLevel } from './logger.js'
import { uploadAttachment, type Attachment } from './attachments.js'
import { ensureProfileRoom, getProfileRoom, setAvatar, setDisplayName } from './heard-rooms.js'
import { createPost } from './posts.js'
import {
  chatLinkPreviews,
  linkPreviewContent,
  messageLinkPreview,
  type LinkPreview,
} from './links.js'
import { autoFollowConnections, getPublicProfileRoom } from './public-profile.js'
import {
  acceptConnection,
  acceptPendingProfileInvites,
  connectionRequests,
  connections,
  declineConnection,
  disconnectConnection,
  pendingConnections,
  relationTo,
  requestConnection,
  type Connection,
  type ConnectionRequest,
  type PendingConnection,
  type ProfileRelation,
} from './connections.js'
import {
  acceptConnectedDmInvites,
  acceptDm,
  acknowledgeDmReceived,
  dmDeliveryStatus,
  dmPartner,
  dmTypingUsers,
  dms,
  ensureDm,
  findDm,
  markDmRead,
  setDmTyping,
  watchDmDeliveryStatus,
  watchDmTyping,
  watchIncomingDmReceived,
  type DmDeliveryStatus,
} from './dm.js'
import { passwordLoginRequest } from './login-request.js'
import { acceptConnectedGroupChatInvites } from './group-chats.js'
import {
  SecretStorageKeyCache,
  ensureOwnDeviceSigned as signOwnDevice,
  recoveryStatus,
  restoreFromRecoveryKey,
  setupRecovery,
  type RecoveryStatus,
  type RestoreResult,
} from './recovery.js'
import {
  roomReadBy,
  roomTypingUsers,
  setRoomTyping,
  watchRoomReadBy,
  watchRoomTyping,
  type MessageSendState,
} from './room-status.js'

export interface HeardClientOptions {
  /** Homeserver base URL, e.g. http://localhost:6167 */
  homeserverUrl: string
  /**
   * Where crypto state lives. `memory` is for tests and short-lived processes:
   * keys are lost on exit and every start is a new device.
   */
  cryptoStore?: 'indexeddb' | 'memory'
  /** Override the device display name shown in device lists. */
  deviceDisplayName?: string
  /** matrix-js-sdk log level. Defaults to 'warn' so the Rust crypto trace stays out of the way. */
  logLevel?: LogLevel
}

export interface LoginOptions {
  username: string
  password: string
  /**
   * Reuse this Matrix device. The crypto store is keyed by it, so cross-signing
   * survives a later password login on the same browser. Omit on a browser that
   * has never signed in as this account.
   */
  deviceId?: string
}

/** What a device needs to come back without a password. Never contains the password. */
export interface HeardSession {
  userId: string
  deviceId: string
  accessToken: string
  homeserverUrl: string
}

export interface CreateRoomOptions {
  name?: string
  /** Defaults to true. Only public profiles are unencrypted. */
  encrypted?: boolean
  /** User ids to invite immediately. */
  invite?: string[]
}

export interface HeardMessage {
  /** Display projection from the bound private Hermes Bot Chat. */
  hermesMirror?: boolean
  /** Matrix time of the event carrying a transcript row, used for read receipts. */
  receiptTs?: number
  /** Stable display row identity; eventId remains the real Matrix receipt target. */
  hermesMirrorId?: string
  /** Session of an early, image-only Hermes row awaiting its final transcript. */
  hermesPhotoPreviewSession?: string
  hermesActivity?: boolean
  /** Preview units carried inside an encrypted AI reply; not a payment receipt. */
  aiReply?: { sourceEventId: string; units: number; mode: 'preview' }
  roomId: string
  eventId: string
  sender: string
  body: string
  /** True when the event arrived encrypted and was decrypted on this device. */
  wasEncrypted: boolean
  /** Server timestamp, ms since epoch. */
  ts: number
  /** Present for image messages. */
  video?: Attachment
  images?: Attachment[]
  image?: Attachment
  /** Sender-fetched link preview carried inside the (encrypted) event content. */
  preview?: LinkPreview
  /** Our own message that the server has not confirmed yet ('sending') or rejected ('failed'). */
  sendState?: MessageSendState
}

export type Unsubscribe = () => void

/**
 * Thin, typed wrapper over matrix-js-sdk with the heard defaults baked in:
 * Rust crypto always on, encrypted rooms by default, one way to log in.
 */
export class HeardClient {
  private client: MatrixClient | null = null
  private readonly options: HeardClientOptions
  private readonly logger
  private readonly secretStorageKeys = new SecretStorageKeyCache()
  private stopDmReceivedWatcher: Unsubscribe | null = null

  constructor(options: HeardClientOptions) {
    this.options = options
    this.logger = createLogger(options.logLevel ?? 'warn')
  }

  /** True between a successful login/resume and logout/stop. */
  get isStarted(): boolean {
    return this.client !== null
  }

  /** The underlying matrix-js-sdk client. Throws before login. */
  get matrix(): MatrixClient {
    if (!this.client) throw new Error('HeardClient: not logged in')
    return this.client
  }

  get userId(): string {
    const id = this.matrix.getUserId()
    if (!id) throw new Error('HeardClient: no user id')
    return id
  }

  get deviceId(): string {
    const id = this.matrix.getDeviceId()
    if (!id) throw new Error('HeardClient: no device id')
    return id
  }

  /**
   * Password login, crypto init and initial sync. Resolves once the client is usable.
   * Without `deviceId` the homeserver allocates a new device, which has no cross-signing
   * keys and is sent to the approve screen.
   */
  async login({ username, password, deviceId }: LoginOptions): Promise<HeardSession> {
    const bootstrap = createClient({ baseUrl: this.options.homeserverUrl, logger: this.logger })
    const res = await bootstrap.loginRequest(
      passwordLoginRequest({
        username,
        password,
        deviceId,
        deviceDisplayName: this.options.deviceDisplayName,
      }),
    )
    const session: HeardSession = {
      userId: res.user_id,
      deviceId: res.device_id,
      accessToken: res.access_token,
      homeserverUrl: this.options.homeserverUrl,
    }
    await this.start(session)
    return session
  }

  /** Come back on a device that already logged in. Crypto state is in the persistent store. */
  async resume(session: HeardSession): Promise<void> {
    await this.start(session)
  }

  get session(): HeardSession {
    return {
      userId: this.userId,
      deviceId: this.deviceId,
      accessToken: this.matrix.getAccessToken() ?? '',
      homeserverUrl: this.options.homeserverUrl,
    }
  }

  private async start(session: HeardSession): Promise<void> {
    if (this.client) throw new Error('HeardClient: already started')
    const persistent = this.options.cryptoStore !== 'memory'
    const store =
      persistent && typeof indexedDB !== 'undefined'
        ? new IndexedDBStore({
            indexedDB,
            dbName: `heard-sync-${session.userId}-${session.deviceId}`,
          })
        : new MemoryStore()

    const client = createClient({
      baseUrl: session.homeserverUrl,
      accessToken: session.accessToken,
      userId: session.userId,
      deviceId: session.deviceId,
      store,
      cryptoCallbacks: this.secretStorageKeys.callbacks(),
      logger: this.logger,
      // heard has no calls, so never ask for TURN servers.
      disableVoip: true,
    })
    try {
      // The SDK requires the store to start after it is attached to the client.
      await client.store.startup()
      await client.initRustCrypto({
        useIndexedDB: persistent,
        cryptoDatabasePrefix: `heard-crypto-${session.userId}-${session.deviceId}`,
      })
      const synced = new Promise<void>((resolve, reject) => {
        const onSync = (state: SyncState): void => {
          if (state === SyncState.Prepared || state === SyncState.Syncing) {
            client.off(ClientEvent.Sync, onSync)
            resolve()
          } else if (state === SyncState.Error) {
            client.off(ClientEvent.Sync, onSync)
            reject(
              client.getSyncStateData()?.error ?? new Error('HeardClient: initial sync failed'),
            )
          }
        }
        client.on(ClientEvent.Sync, onSync)
      })
      await Promise.all([
        synced,
        client.startClient({
          initialSyncLimit: 20,
          pendingEventOrdering: PendingEventOrdering.Detached,
        }),
      ])
    } catch (error) {
      client.stopClient()
      await client.store.destroy().catch(() => undefined)
      throw error
    }
    this.client = client
    this.stopDmReceivedWatcher = watchIncomingDmReceived(client, (error) =>
      this.logger.warn('Could not acknowledge received DM', error),
    )
  }

  /** The user's own profile room, created on first call. Idempotent. */
  ensureProfileRoom(displayName?: string): Promise<string> {
    return ensureProfileRoom(this.matrix, displayName)
  }

  /** Room id of the user's profile room, or null before it exists. */
  get profileRoomId(): string | null {
    return getProfileRoom(this.matrix)?.roomId ?? null
  }

  /** Current display name from the Matrix profile, or null if unset. */
  async getDisplayName(): Promise<string | null> {
    const profile = await this.matrix.getProfileInfo(this.userId).catch(() => null)
    return profile?.displayname ?? null
  }

  setDisplayName(displayName: string): Promise<void> {
    return setDisplayName(this.matrix, displayName)
  }

  /** Uploads and sets the profile photo, then shares the change in the profile feed. */
  async setAvatar(file: Blob, contentType: string): Promise<string> {
    const url = await setAvatar(this.matrix, file, contentType)
    const publicRoom = getPublicProfileRoom(this.matrix)
    if (publicRoom)
      await this.matrix.sendStateEvent(publicRoom.roomId, EventType.RoomAvatar, { url }, '')
    const rooms = [getProfileRoom(this.matrix), publicRoom].filter(
      (room): room is Room => room !== null,
    )
    for (const room of rooms) {
      const image = await uploadAttachment(this.matrix, room, { blob: file, mimetype: contentType })
      await createPost(this.matrix, room.roomId, 'Updated my profile photo', [image])
    }
    return url
  }

  // Connections ---------------------------------------------------------------

  connections(): Connection[] {
    return connections(this.matrix)
  }

  connectionRequests(): ConnectionRequest[] {
    return connectionRequests(this.matrix)
  }

  pendingConnections(): PendingConnection[] {
    return pendingConnections(this.matrix)
  }

  relationTo(userId: string): ProfileRelation {
    return relationTo(this.matrix, userId)
  }

  requestConnection(userId: string, reason?: string): Promise<string> {
    return requestConnection(this.matrix, userId, reason)
  }

  acceptConnection(userId: string): Promise<void> {
    return acceptConnection(this.matrix, userId)
  }

  declineConnection(userId: string): Promise<void> {
    return declineConnection(this.matrix, userId)
  }

  disconnectConnection(userId: string): Promise<void> {
    return disconnectConnection(this.matrix, userId)
  }

  acceptPendingProfileInvites(): Promise<string[]> {
    return acceptPendingProfileInvites(this.matrix)
  }

  /** Follow the public posts of every connection not followed yet. Best-effort; never throws. */
  autoFollowConnections(): Promise<string[]> {
    return autoFollowConnections(this.matrix)
  }

  // Direct messages -----------------------------------------------------------

  dms(): Room[] {
    return dms(this.matrix)
  }

  findDm(userId: string): Room | null {
    return findDm(this.matrix, userId)
  }

  dmPartner(room: Room): string | null {
    return dmPartner(this.matrix, room)
  }

  ensureDm(userId: string): Promise<string> {
    return ensureDm(this.matrix, userId)
  }

  acceptDm(roomId: string): Promise<void> {
    return acceptDm(this.matrix, roomId)
  }

  acceptConnectedDmInvites(): Promise<string[]> {
    return acceptConnectedDmInvites(this.matrix, (userId) =>
      connections(this.matrix).some((person) => person.userId === userId),
    )
  }

  /** Group chat invitations from connections join at once, like their DMs. */
  acceptConnectedGroupChatInvites(): Promise<string[]> {
    return acceptConnectedGroupChatInvites(this.matrix, (userId) =>
      connections(this.matrix).some((person) => person.userId === userId),
    )
  }

  /** Confirm a specific incoming DM has synced and decrypted on this device. */
  acknowledgeDmReceived(roomId: string, eventId: string): Promise<string> {
    return acknowledgeDmReceived(this.matrix, roomId, eventId)
  }

  /** Latest delivery state known for an outgoing DM. */
  dmDeliveryStatus(roomId: string, eventId: string): DmDeliveryStatus {
    return dmDeliveryStatus(this.matrix, roomId, eventId)
  }

  /** Mark a decrypted incoming DM read using a standard Matrix read receipt. */
  markDmRead(roomId: string, eventId: string): Promise<void> {
    return markDmRead(this.matrix, roomId, eventId)
  }

  /** Set or clear this user's standard Matrix typing state. */
  setDmTyping(roomId: string, isTyping: boolean, timeoutMs?: number): Promise<void> {
    return setDmTyping(this.matrix, roomId, isTyping, timeoutMs)
  }

  dmTypingUsers(roomId: string): string[] {
    return dmTypingUsers(this.matrix, roomId)
  }

  onDmTyping(roomId: string, handler: (userIds: string[]) => void): Unsubscribe {
    return watchDmTyping(this.matrix, roomId, handler)
  }

  /** Typing state in any joined conversation (DMs and group chats). */
  setTyping(roomId: string, isTyping: boolean, timeoutMs?: number): Promise<void> {
    return setRoomTyping(this.matrix, roomId, isTyping, timeoutMs)
  }

  typingUsers(roomId: string): string[] {
    return roomTypingUsers(this.matrix, roomId)
  }

  onTyping(roomId: string, handler: (userIds: string[]) => void): Unsubscribe {
    return watchRoomTyping(this.matrix, roomId, handler)
  }

  /** Other joined members with a public read receipt at or after this event. */
  readBy(roomId: string, eventId: string): string[] {
    return roomReadBy(this.matrix, roomId, eventId)
  }

  onReadBy(roomId: string, eventId: string, handler: (userIds: string[]) => void): Unsubscribe {
    return watchRoomReadBy(this.matrix, roomId, eventId, handler)
  }

  onDmDeliveryStatus(
    roomId: string,
    eventId: string,
    handler: (status: DmDeliveryStatus) => void,
  ): Unsubscribe {
    return watchDmDeliveryStatus(this.matrix, roomId, eventId, handler)
  }

  /** Recovery: secret storage, key backup and cross-signing state for this account and device. */
  recoveryStatus(): Promise<RecoveryStatus> {
    return recoveryStatus(this.matrix)
  }

  /**
   * If this device already has the cross-signing private keys, publish a fresh
   * signature. Used after password login recreates a device the server deleted.
   */
  ensureOwnDeviceSigned(): Promise<void> {
    return signOwnDevice(this.matrix)
  }

  /** First device: sets up recovery and returns the recovery key once. Show it, then forget it. */
  setupRecovery(password: string): Promise<string> {
    return setupRecovery(this.matrix, this.secretStorageKeys, password)
  }

  /** New device: unlocks with the recovery key, restores history keys, cross-signs this device. */
  restoreFromRecoveryKey(encodedRecoveryKey: string): Promise<RestoreResult> {
    return restoreFromRecoveryKey(this.matrix, this.secretStorageKeys, encodedRecoveryKey)
  }

  /** Stops syncing and releases the crypto store. Safe to call twice. */
  async logout(): Promise<void> {
    if (!this.client) return
    this.stopDmReceivedWatcher?.()
    this.stopDmReceivedWatcher = null
    this.client.stopClient()
    forgetHistoryCache(this.client)
    await clearHistoryCache()
    await this.client.logout(true).catch(() => undefined)
    this.secretStorageKeys.clear()
    this.client = null
  }

  /** Stop syncing without invalidating the device. Used by tests to simulate closing the app. */
  stop(): void {
    this.stopDmReceivedWatcher?.()
    this.stopDmReceivedWatcher = null
    this.client?.stopClient()
    this.client = null
  }

  /** Creates a private room, encrypted unless told otherwise. Returns the room id. */
  async createRoom({
    name,
    encrypted = true,
    invite = [],
  }: CreateRoomOptions = {}): Promise<string> {
    const { room_id } = await this.matrix.createRoom({
      name,
      invite,
      visibility: Visibility.Private,
      preset: Preset.PrivateChat,
      initial_state: encrypted
        ? [
            {
              type: EventType.RoomEncryption,
              state_key: '',
              content: { algorithm: MEGOLM_ALGORITHM },
            },
          ]
        : [],
    })
    return room_id
  }

  async invite(roomId: string, userId: string): Promise<void> {
    await this.matrix.invite(roomId, userId)
  }

  async join(roomId: string): Promise<void> {
    await this.matrix.joinRoom(roomId)
  }

  /** Resolves with the room id the next time this user is invited somewhere. */
  waitForInvite(): Promise<string> {
    return new Promise((resolve) => {
      const onMembership = (room: Room, membership: string): void => {
        if (membership === 'invite') {
          this.matrix.off(RoomEvent.MyMembership, onMembership)
          resolve(room.roomId)
        }
      }
      this.matrix.on(RoomEvent.MyMembership, onMembership)
    })
  }

  /**
   * Resolves once this client sees `userId` as a joined member of the room.
   * Send after this, not after the other side's join call, or the message may be
   * encrypted before their device is known.
   */
  waitForMember(roomId: string, userId: string): Promise<void> {
    return new Promise((resolve) => {
      const isJoined = (): boolean =>
        this.matrix.getRoom(roomId)?.getMember(userId)?.membership === 'join'
      if (isJoined()) return resolve()
      const onMembers = (): void => {
        if (isJoined()) {
          this.matrix.off(RoomStateEvent.Members, onMembers)
          resolve()
        }
      }
      this.matrix.on(RoomStateEvent.Members, onMembers)
    })
  }

  /**
   * Sends a plain text message. Encryption happens automatically in encrypted rooms. A link
   * preview the sender already fetched rides inside the same (encrypted) content.
   */
  /** A preview is attached only where chatLinkPreviews allows it (never in encrypted chats). */
  async sendText(roomId: string, body: string, preview?: LinkPreview): Promise<string> {
    const allowed = chatLinkPreviews(this.matrix.getRoom(roomId))
    const { event_id } = await this.matrix.sendMessage(roomId, {
      msgtype: MsgType.Text,
      body,
      ...(allowed ? linkPreviewContent(false, body, preview) : {}),
    } as never)
    return event_id
  }

  /** Fires for every text message this client can read, after decryption where needed. */
  onMessage(handler: (message: HeardMessage) => void): Unsubscribe {
    const deliver = (event: MatrixEvent): void => {
      if (event.getType() !== EventType.RoomMessage || event.isDecryptionFailure()) return
      const content = event.getContent<{ msgtype?: string; body?: string }>()
      if (content.msgtype !== MsgType.Text || typeof content.body !== 'string') return
      const preview = messageLinkPreview(content, content.body)
      handler({
        roomId: event.getRoomId() ?? '',
        eventId: event.getId() ?? '',
        sender: event.getSender() ?? '',
        body: content.body,
        wasEncrypted: event.isEncrypted(),
        ts: event.getTs(),
        ...(preview ? { preview } : {}),
      })
    }
    const onTimeline = (event: MatrixEvent): void => {
      if (event.isBeingDecrypted() || event.shouldAttemptDecryption()) {
        event.once(MatrixEventEvent.Decrypted, () => deliver(event))
        return
      }
      deliver(event)
    }
    this.matrix.on(RoomEvent.Timeline, onTimeline)
    return () => this.matrix.off(RoomEvent.Timeline, onTimeline)
  }
}
