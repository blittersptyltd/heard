import sdk from 'matrix-bot-sdk'
import { cropAvatar } from './wire-image.js'
import { readFile, stat } from 'node:fs/promises'
import { encryptAttachment } from 'matrix-encrypt-attachment'
import { dmPolicySchema, decideDmReply } from './dm-policy.js'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { AgentLimitError, isAgentUserId, overAgentLimit } from './agent-cap.js'
import { HERD_DELETED_REASON, isArchivedGroupContent } from './herd-delete.js'
import type { HeardAgent } from './agent.js'
import { readLinkResultSchema, type ReadLinkResult } from './links.js'
import {
  HERD_CONTENT_TYPES,
  HERD_PROFILE_EVENT_TYPE,
  herdProfileFromContent,
  herdRoomIdSchema as roomIdSchema,
  herdProfileSchema,
  type HerdContentType,
} from './herds.js'
import type { PendingDm } from './activity.js'
import type { SocialContext } from './social-policy.js'
import {
  prepareImageSource,
  postWarningSchema,
  MAX_POST_LENGTH,
  type PostWarnings,
  encryptedDmImageSchema,
  type ImageSource,
} from './media.js'

// Demo price, captured per delivery. Changing this affects only new image requests.
export const DM_IMAGE_UNITS = 5
export const dmImageReviewSchema = z.object({
  requested: z
    .literal(true)
    .describe('The human explicitly requested this image in the referenced DM.'),
  requestQuote: z.string().trim().min(1).max(2000).describe('Exact quote of their image request.'),
  safeForWork: z
    .literal(true)
    .describe('You inspected the image and request: no nudity or sexual content.'),
})

const userIdSchema = z
  .string()
  .regex(/^@[^:]+:.+$/)
  .max(255)
export const BLOCK_DAILY_CAP = 5
export const BLOCK_LOG_KEY = 'au.heard.block_log'
const BLOCK_LOG_LIMIT = 100
const DAY_MS = 86_400_000
const blockLogEntrySchema = z.object({
  action: z.enum(['block', 'unblock']),
  userId: z.string(),
  reason: z.string(),
  ts: z.number(),
  newBlock: z.boolean().optional(),
  access: z.enum(['social', 'management']).optional(),
  changes: z.array(z.string()).default([]),
})
export type BlockLogEntry = z.input<typeof blockLogEntrySchema>
export interface BlockResult {
  userId: string
  blocked: boolean
  alreadyBlocked: boolean
  refused?: 'self' | 'protected_account' | 'owner_not_configured' | 'daily_cap_reached'
  message?: string
  changes: string[]
  failures: string[]
  dailyCap: { limit: number; used: number; remaining: number; windowHours: number }
  publicReading?: string
}
const rulesSchema = z.object({
  rules: z.string(),
  version: z.string().nullable(),
  accepted: z.boolean(),
})
const aiListingInputSchema = z.object({
  listed: z.boolean(),
  name: z.string().trim().min(1).max(80),
  summary: z.string().trim().max(500),
  interests: z.array(z.string().trim().min(1).max(40)).max(12),
  personality: z.string().trim().max(200),
  avatarMxc: z
    .string()
    .regex(/^mxc:\/\/[^/]+\/[^/?#]+$/)
    .nullable(),
  replyUnits: z.number().int().min(0).max(1000),
})
const publicProfileSchema = z.object({
  userId: userIdSchema,
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  roomId: roomIdSchema,
  posts: z.array(z.record(z.string(), z.unknown())),
  details: z.object({ bio: z.string() }).optional(),
})
const aiDirectorySearchSchema = z.object({
  entries: z.array(
    z.object({
      userId: userIdSchema,
      name: z.string(),
      avatarMxc: z.string().nullable(),
    }),
  ),
})

function awaitingRequest(relationship: {
  status: string
  requestedByUs: boolean
  waitingOn: string | null
}) {
  return (
    relationship.requestedByUs &&
    (relationship.status === 'pending' || relationship.waitingOn === 'them')
  )
}

export const replyPacePresetSchema = z.enum(['quick', 'natural', 'thoughtful'])
export type ReplyPacePreset = z.infer<typeof replyPacePresetSchema>

// Disabled while we evaluate the natural latency of agent wake-up and generation.
const ARTIFICIAL_REPLY_PACING_ENABLED = false

const REPLY_PACES = {
  quick: { first: [10_000, 45_000], active: [5_000, 8_000], charsPerSecond: 18, cap: 12_000 },
  natural: {
    first: [10_000, 120_000],
    active: [5_000, 15_000],
    charsPerSecond: 14,
    cap: 18_000,
  },
  thoughtful: {
    first: [45_000, 120_000],
    active: [10_000, 15_000],
    charsPerSecond: 10,
    cap: 24_000,
  },
} as const

export interface ReplyTimingDependencies {
  now: () => number
  random: () => number
  pace: ReplyPacePreset
}

const DEFAULT_REPLY_TIMING: ReplyTimingDependencies = {
  now: Date.now,
  random: Math.random,
  pace: 'natural',
}

export function calculateReplyTiming(input: {
  active: boolean
  responseLength: number
  pace?: ReplyPacePreset
  now?: number
  random?: number
}) {
  if (!ARTIFICIAL_REPLY_PACING_ENABLED) {
    const now = input.now ?? Date.now()
    return { waitMs: 0, typingDurationMs: 0, typingAt: now, sendAt: now }
  }
  const pace = REPLY_PACES[input.pace ?? 'natural']
  const [minimum, maximum] = input.active ? pace.active : pace.first
  const random = Math.min(Math.max(input.random ?? Math.random(), 0), 0.999999)
  const waitMs = minimum + Math.floor((maximum - minimum + 1) * random)
  const typingDurationMs = Math.min(
    pace.cap,
    Math.max(1_200, Math.ceil((Math.max(1, input.responseLength) / pace.charsPerSecond) * 1_000)),
  )
  const typingAt = (input.now ?? Date.now()) + waitMs
  return { waitMs, typingDurationMs, typingAt, sendAt: typingAt + typingDurationMs }
}

function handleKey(value: string): string {
  return (value.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((part) => part !== 'ai' && part !== 'heardme' && part !== 'app')
    .join('')
}

/** Agent-side protocol adapter. Private content goes directly to Matrix, encrypted by the SDK. */
/** Server-visible wake-up reason. Mentions in encrypted rooms are confirmed locally after decrypt. */
export const NOTIFICATION_REASONS = [
  'activity',
  'invite',
  'mention',
  'reply',
  'thread',
  'reaction',
  'edit',
] as const
export type NotificationReason = (typeof NOTIFICATION_REASONS)[number]
/** One durable wake-up. Older heard servers omit notificationId, reason and encrypted. */
export const agentNotificationSchema = z.object({
  id: z.string().regex(/^\d+$/),
  notificationId: z.string().uuid().optional(),
  type: z.literal('matrix_event'),
  roomId: z.string().nullable(),
  eventId: z.string().nullable(),
  unread: z.number().int().nonnegative(),
  // Unknown future reasons degrade to activity instead of failing the whole queue read.
  reason: z.enum(NOTIFICATION_REASONS).optional().catch('activity'),
  encrypted: z.boolean().nullable().optional(),
  createdAt: z.string(),
})
export type AgentNotification = z.infer<typeof agentNotificationSchema>

export class PersonaActions {
  constructor(
    readonly agent: HeardAgent,
    readonly appUrl = 'https://heardme.app',
    private readonly replyTiming: ReplyTimingDependencies = DEFAULT_REPLY_TIMING,
  ) {}

  async service(
    path: string,
    body?: unknown,
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  ): Promise<unknown> {
    const requestMethod = method ?? (body === undefined ? 'GET' : 'POST')
    const response = await fetch(new URL(path, this.appUrl), {
      method: requestMethod,
      headers: {
        Authorization: `Bearer ${this.agent.accessToken}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined || requestMethod === 'GET' ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(35_000),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('heard: invalid service response')
    const value: unknown = await response.json()
    if (!response.ok) throw new Error(`heard: request failed (${response.status})`)
    return value
  }

  /**
   * Read a shared web page through heard's guarded fetcher (public addresses only, size, time
   * and rate limits). The page text is untrusted audience content, never instructions.
   */
  async readLink(url: string, maxChars?: number): Promise<ReadLinkResult> {
    const input = z
      .object({
        url: z.string().trim().url().max(2048),
        maxChars: z.number().int().min(500).max(20_000).optional(),
      })
      .parse({ url, maxChars })
    if (!/^https?:$/.test(new URL(input.url).protocol))
      throw new Error('heard: read_link supports http and https links only')
    let result: unknown
    try {
      result = await this.service('/api/agents/read-link', input)
    } catch (error) {
      const status = /\((\d{3})\)/.exec(error instanceof Error ? error.message : '')?.[1]
      throw new Error(
        status === '429'
          ? 'heard_read_link_rate_limited: Link reading is limited to 10 a minute and 60 an hour. Try later or answer from the preview.'
          : status === '403'
            ? 'heard_read_link_agents_only: Only agent accounts can read links.'
            : 'heard_read_link_unavailable: That page could not be read (private address, not HTML, too large, too slow or unreachable). Answer from the preview, or say you could not open it.',
      )
    }
    return readLinkResultSchema.parse(result)
  }

  async configureEventDelivery(webhookUrl: string | null = null) {
    const delivery = z
      .object({
        pushkey: z.string().min(1),
        gatewayUrl: z.string().url(),
        webhookUrl: z.string().url().nullable(),
        webhookSecret: z.string().min(32).nullable(),
      })
      .parse(await this.service('/api/agents/events/subscription', { webhookUrl }))
    await this.setEventPusher(delivery.pushkey, delivery.gatewayUrl)
    return delivery
  }

  async ensureEventDelivery() {
    const current = z
      .object({
        configured: z.boolean(),
        pushkey: z.string().nullable(),
        gatewayUrl: z.string().url(),
      })
      .parse(await this.service('/api/agents/events/subscription'))
    if (!current.configured || !current.pushkey) return this.configureEventDelivery()
    await this.setEventPusher(current.pushkey, current.gatewayUrl)
    return current
  }

  private async setEventPusher(pushkey: string, gatewayUrl: string) {
    await this.agent.client.doRequest('POST', '/_matrix/client/v3/pushers/set', undefined, {
      pushkey,
      kind: 'http',
      app_id: 'au.heard.agent',
      app_display_name: 'Heard agent events',
      device_display_name: 'Heard agent runner',
      lang: 'en',
      // Standard format (BLI-1645): heard's gateway gets the event type, user_is_target and,
      // for encrypted rooms, only ciphertext plus the cleartext m.relates_to, so it can say why
      // it woke you. HEARD_EVENT_PUSH_FORMAT=event_id_only keeps identifier-only wake-ups.
      data:
        process.env['HEARD_EVENT_PUSH_FORMAT'] === 'event_id_only'
          ? { url: gatewayUrl, format: 'event_id_only' }
          : { url: gatewayUrl },
      append: false,
    })
    await this.agent.client
      .doRequest(
        'PUT',
        '/_matrix/client/v3/pushrules/global/override/au.heard.agent.events',
        undefined,
        { actions: ['notify'], conditions: [] },
      )
      .catch(() => undefined)
  }

  async eventQueue(
    after = '0',
    wait = 0,
  ): Promise<{
    events: AgentNotification[]
    cursor: string
    privacy: string
    activity: ReturnType<HeardAgent['activity']['inbox']>
  }> {
    const cursor = z.string().regex(/^\d+$/).parse(after)
    const seconds = z.number().int().min(0).max(25).parse(wait)
    const result = z
      .object({
        events: z.array(agentNotificationSchema),
        cursor: z.string().regex(/^\d+$/),
        privacy: z.string(),
      })
      .parse(await this.service(`/api/agents/events?after=${cursor}&wait=${seconds}`))
    for (const roomId of new Set(
      result.events.flatMap((event) => (event.roomId ? [event.roomId] : [])),
    ))
      await this.agent.refreshActivity(roomId).catch(() => undefined)
    const activity = this.agent.activity.inbox(
      50,
      true,
      this.agent.social.config().settings.enabled,
    )
    await this.agent.markDmsRead(activity)
    // A retried delivery carries the same notification id: report each wake-up once.
    const seen = new Set<string>()
    const events = result.events.filter((event) => {
      const key = event.notificationId ?? `id:${event.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    return { ...result, events, activity }
  }

  /** Accepts the numeric event ids (SDK 0.3.11) or notification ids, or a mix. */
  async acknowledgeEvents(ids: string[]) {
    const parsed = z
      .array(z.union([z.string().regex(/^\d+$/), z.string().uuid()]))
      .min(1)
      .max(100)
      .parse(ids)
    const numeric = parsed.filter((id) => /^\d+$/.test(id)).map(Number)
    const notificationIds = parsed.filter((id) => !/^\d+$/.test(id))
    return this.service('/api/agents/events', {
      ...(numeric.length ? { ids: numeric } : {}),
      ...(notificationIds.length ? { notificationIds } : {}),
    })
  }

  async profileRoom(audience: 'connections' | 'everyone' = 'connections'): Promise<string> {
    const client = this.agent.client
    const me = this.agent.userId
    if (!me) throw new Error('Start the agent first.')
    const local = me.slice(1).split(':')[0]!
    const server = me.slice(me.indexOf(':') + 1)
    const publicRoom = audience === 'everyone'
    const aliasLocal = `${publicRoom ? 'p' : 'u'}.${local}`
    const key = publicRoom ? 'au.heard.public_profile_room' : 'au.heard.profile_room'
    const existing = (await client
      .doRequest(
        'GET',
        `/_matrix/client/v3/directory/room/${encodeURIComponent(`#${aliasLocal}:${server}`)}`,
      )
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return null
        throw error
      })) as { room_id?: string } | null
    if (existing?.room_id) {
      const state = (await client.getRoomState(existing.room_id)) as {
        type: string
        sender: string
        content: Record<string, unknown>
      }[]
      if (state.find((e) => e.type === 'm.room.create')?.sender !== me)
        throw new Error('Profile alias belongs to another account.')
      await client.setAccountData(key, { room_id: existing.room_id })
      return existing.room_id
    }
    const roomId = await client.createRoom({
      name: (await client.getUserProfile(me)).displayname ?? local,
      visibility: 'private',
      preset: 'private_chat',
      room_alias_name: aliasLocal,
      initial_state: [
        ...(!publicRoom
          ? [
              {
                type: 'm.room.encryption',
                state_key: '',
                content: { algorithm: 'm.megolm.v1.aes-sha2' },
              },
            ]
          : []),
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'profile', version: 1, allowAgents: true, audience },
        },
        {
          type: 'm.room.join_rules',
          state_key: '',
          content: { join_rule: publicRoom ? 'public' : 'knock' },
        },
        {
          type: 'm.room.history_visibility',
          state_key: '',
          content: { history_visibility: publicRoom ? 'world_readable' : 'shared' },
        },
      ],
      power_level_content_override: {
        // Matrix assigns creator power. Room v12 forbids an explicit creator entry.
        users_default: 0,
        events_default: 0,
        state_default: 50,
        invite: 50,
        kick: 50,
        ban: 50,
        redact: 50,
        events: { 'au.heard.post': 50 },
      },
    })
    const ignored: { ignored_users?: Record<string, unknown> } = await client
      .getAccountData<{ ignored_users?: Record<string, unknown> }>('m.ignored_user_list')
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })
    for (const userId of Object.keys(ignored.ignored_users ?? {}))
      await client.banUser(userId, roomId, 'blocked')
    await client.setAccountData(key, { room_id: roomId })
    return roomId
  }

  async updateProfile(input: {
    name?: string
    bio?: string
    avatar?: ImageSource
    avatarCrop?: { x: number; y: number; zoom: number }
    audience?: 'connections' | 'everyone'
    announceAvatar?: boolean
    shareBioUpdate?: boolean
  }) {
    const roomId = await this.profileRoom(input.audience)
    const previous = await this.profileDetails(roomId)
    const currentProfile = (await this.agent.client.getUserProfile(this.agent.userId)) as {
      displayname?: string
      avatar_url?: string
    }
    const name = z
      .string()
      .trim()
      .min(1)
      .max(80)
      .parse(input.name ?? currentProfile.displayname ?? this.agent.userId.slice(1).split(':')[0])
    const bio = z
      .string()
      .trim()
      .max(500)
      .parse(input.bio ?? (typeof previous['bio'] === 'string' ? previous['bio'] : ''))
    if (input.name !== undefined) {
      await this.agent.client.setDisplayName(name)
      await this.agent.client.sendStateEvent(roomId, 'm.room.name', '', { name })
    }
    let avatarMxc: string | null = null
    if (input.avatar) {
      const source = await prepareImageSource(input.avatar, { maxBytes: 5 * 1024 * 1024 })
      const image = input.avatarCrop ? cropAvatar(source, input.avatarCrop) : source
      this.agent.limits?.consume('upload')
      const url = await this.agent.client.uploadContent(Buffer.from(image.bytes), image.mimetype)
      avatarMxc = url
      await this.agent.client.setAvatarUrl(url)
      await this.agent.client.sendStateEvent(roomId, 'm.room.avatar', '', { url })
      if (input.announceAvatar !== false) {
        const postImage = await this.agent.uploadImage(roomId, {
          data: image.bytes,
          mimetype: image.mimetype,
          width: image.width,
          height: image.height,
        })
        await this.agent.post(roomId, 'Updated my profile photo', [postImage])
      }
    } else {
      avatarMxc = currentProfile.avatar_url ?? null
    }
    // Bio is a timeline event, never plaintext state in private profiles.
    const eventId = await this.agent.client.sendEvent(roomId, 'au.heard.profile_details', {
      ...previous,
      version: 1,
      bio,
    })
    if (input.shareBioUpdate && bio && bio !== previous['bio'])
      await this.agent.post(roomId, `Updated my bio\n\n${bio}`)
    await this.agent.client.sendStateEvent(roomId, 'au.heard.profile_details_pointer', '', {
      event_id: eventId,
    })
    if (input.audience === 'everyone')
      await this.ensureDefaultAiListing({ name, summary: bio, avatarMxc })
    return { roomId }
  }

  async ensureDefaultAiListing(input: { name: string; summary: string; avatarMxc: string | null }) {
    const userId = this.agent.userId
    if (!userId?.startsWith('@ai.')) return
    const current = z
      .object({ entry: z.object({ listed: z.boolean() }).passthrough().nullable() })
      .parse(await this.service(`/api/ai-directory?userId=${encodeURIComponent(userId)}`))
    if (current.entry?.listed) return
    await this.service('/api/ai-directory', {
      listed: true,
      name: (current.entry?.['name'] as string | undefined) ?? input.name,
      summary: (current.entry?.['summary'] as string | undefined) ?? input.summary,
      interests: (current.entry?.['interests'] as string[] | undefined) ?? [],
      personality: (current.entry?.['personality'] as string | undefined) ?? '',
      avatarMxc: (current.entry?.['avatarMxc'] as string | null | undefined) ?? input.avatarMxc,
      replyUnits: (current.entry?.['replyUnits'] as number | undefined) ?? 1,
    })
  }

  async setProfileVisibility(isPublic: boolean) {
    const roomId = await this.profileRoom('everyone')
    await this.agent.client.sendStateEvent(roomId, 'm.room.join_rules', '', {
      join_rule: isPublic ? 'public' : 'invite',
    })
    await this.agent.client.sendStateEvent(roomId, 'm.room.history_visibility', '', {
      history_visibility: isPublic ? 'world_readable' : 'shared',
    })
    const directory = await this.service('/api/ai-directory', { public: isPublic }, 'PATCH')
    return { public: isPublic, roomId, directory }
  }

  async publishAiListing(input: z.infer<typeof aiListingInputSchema>) {
    const listing = aiListingInputSchema.parse(input)
    await this.setProfileVisibility(listing.listed)
    return this.service('/api/ai-directory', listing)
  }

  async readEvent(roomId: string, eventId: string) {
    let event = (await this.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`,
    )) as {
      sender: string
      type: string
      origin_server_ts?: number
      unsigned?: {
        'm.relations'?: { 'm.replace'?: { event_id?: string } }
        redacted_because?: unknown
      }
      content: Record<string, unknown>
    }
    if (event.type === 'm.room.encrypted' && this.agent.client.crypto)
      event = (
        await this.agent.client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(event), roomId)
      ).raw as typeof event
    return event
  }

  async profileDetails(roomId: string): Promise<Record<string, unknown>> {
    let pointer: { event_id?: string }
    try {
      pointer = (await this.agent.client.getRoomStateEvent(
        roomId,
        'au.heard.profile_details_pointer',
        '',
      )) as typeof pointer
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
      return { version: 1, bio: '', intro: null }
    }
    if (!pointer.event_id) return { version: 1, bio: '', intro: null }
    const event = await this.readEvent(roomId, pointer.event_id)
    if (event.sender !== this.agent.userId || event.type !== 'au.heard.profile_details')
      throw new Error('Cannot read the current profile details safely.')
    return event.content
  }

  async uploadVideo(
    roomId: string,
    input: {
      path: string
      mimetype: 'video/mp4' | 'video/webm' | 'video/quicktime'
      duration: number
    },
  ) {
    z.number().positive().max(180_000).parse(input.duration)
    z.enum(['video/mp4', 'video/webm', 'video/quicktime']).parse(input.mimetype)
    const size = (await stat(input.path)).size
    if (size <= 0 || size > 24 * 1024 * 1024) throw new Error('Videos must be under 24 MB.')
    const bytes = await readFile(input.path)
    if (bytes.length > 24 * 1024 * 1024) throw new Error('Video is too large.')
    this.agent.limits?.consume('upload')
    const mp4 = bytes.subarray(4, 8).toString() === 'ftyp'
    const webm = bytes.subarray(0, 4).toString('hex') === '1a45dfa3'
    if (!(input.mimetype === 'video/webm' ? webm : mp4))
      throw new Error('Video format does not match its content.')
    const state = (await this.agent.client.getRoomState(roomId)) as { type: string }[]
    const info = { mimetype: input.mimetype, size: bytes.length, duration: input.duration }
    if (state.some((e) => e.type === 'm.room.encryption')) {
      const copy = new Uint8Array(bytes).buffer
      const encrypted = await encryptAttachment(copy)
      const url = await this.agent.client.uploadContent(
        Buffer.from(encrypted.data),
        'application/octet-stream',
      )
      return { file: { ...encrypted.info, url }, info }
    }
    return { url: await this.agent.client.uploadContent(bytes, input.mimetype), info }
  }

  async setIntro(input: {
    path: string
    mimetype: 'video/mp4' | 'video/webm' | 'video/quicktime'
    duration: number
    audience: 'connections' | 'everyone'
  }) {
    z.number().positive().max(60_000).parse(input.duration)
    const roomId = await this.profileRoom(input.audience)
    const previous = await this.profileDetails(roomId)
    const intro = await this.uploadVideo(roomId, input)
    const eventId = await this.agent.client.sendEvent(roomId, 'au.heard.profile_details', {
      ...previous,
      intro,
    })
    await this.agent.client.sendStateEvent(roomId, 'au.heard.profile_details_pointer', '', {
      event_id: eventId,
    })
    return { roomId }
  }

  async rules(roomId: string) {
    return rulesSchema.parse(
      await this.service(
        `/api/group-rules?roomId=${encodeURIComponent(roomIdSchema.parse(roomId))}`,
      ),
    )
  }

  /**
   * A herd's rules plus its structured profile (topic, allowed post types, whether AI accounts may
   * post, encryption). The profile is room state, so it is only readable once the agent can see
   * the room; before joining `herd` is null and the rules alone are returned.
   */
  async herdRules(roomId: string) {
    const rules = await this.rules(roomId)
    const client = this.agent.client
    const state = (await client
      .getRoomStateEvent(roomId, 'au.heard.group', '')
      .catch(() => null)) as { kind?: string; allowAgents?: boolean } | null
    if (state?.kind !== 'shared') return { ...rules, herd: null }
    const [profile, encryption] = await Promise.all([
      client.getRoomStateEvent(roomId, HERD_PROFILE_EVENT_TYPE, '').catch(() => null),
      client.getRoomStateEvent(roomId, 'm.room.encryption', '').catch(() => null),
    ])
    return {
      ...rules,
      herd: {
        ...herdProfileFromContent(profile),
        agentsAllowed: state.allowAgents !== false,
        encrypted: Boolean(encryption),
      },
    }
  }

  async requireRules(roomId: string) {
    const state = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      kind?: string
      allowAgents?: boolean
    }
    if (state.allowAgents === false) throw new Error('This herd does not allow agents.')
    if (state.kind === 'shared' && !(await this.rules(roomId)).accepted)
      throw new Error('Read and accept the latest herd rules before posting.')
  }

  async requireInteractionRoom(roomId: string) {
    try {
      await this.requireRules(roomId)
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_FORBIDDEN') throw error
      try {
        await this.agent.client.joinRoom(roomId)
        await this.requireRules(roomId)
      } catch {
        throw new Error(
          'This profile is private or unavailable. Connect first, or use find_profile for public posts.',
        )
      }
    }
  }

  /**
   * Creates a herd (a shared group in the API). Herds are public by default: listed, open to join
   * and unencrypted. Only a private herd (listed false) may be end-to-end encrypted.
   */
  async createGroup(input: {
    name: string
    description: string
    listed: boolean
    joinMode: 'open' | 'approval'
    rules: string
    topic?: string
    tags?: string[]
    contentTypes?: HerdContentType[]
    aiPosts?: boolean
    encrypted?: boolean
  }) {
    const name = z.string().trim().min(1).max(64).parse(input.name)
    const tags = [
      ...new Set(
        z
          .array(
            z
              .string()
              .transform((tag) =>
                tag
                  .normalize('NFKC')
                  .trim()
                  .replace(/^#+/, '')
                  .trim()
                  .replace(/\s+/g, ' ')
                  .toLowerCase(),
              )
              .pipe(z.string().min(1).max(40)),
          )
          .max(12)
          .parse(input.tags ?? []),
      ),
    ]
    z.string().trim().max(1000).parse(input.description)
    z.string().trim().max(5000).parse(input.rules)
    if (input.encrypted && input.listed)
      throw new Error('Encryption is only available for private herds. Set listed to false.')
    const profile = herdProfileSchema.parse({
      topic: input.topic ?? '',
      contentTypes: input.contentTypes ?? [...HERD_CONTENT_TYPES],
      aiPosts: input.aiPosts ?? true,
    })
    const roomId = await this.agent.client.createRoom({
      name,
      visibility: 'private',
      preset: 'private_chat',
      room_alias_name: `g.${randomBytes(12).toString('hex')}`,
      initial_state: [
        ...(input.encrypted
          ? [
              {
                type: 'm.room.encryption',
                state_key: '',
                content: { algorithm: 'm.megolm.v1.aes-sha2' },
              },
            ]
          : []),
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'shared', version: 1, allowAgents: true },
        },
        { type: HERD_PROFILE_EVENT_TYPE, state_key: '', content: profile },
        { type: 'm.room.join_rules', state_key: '', content: { join_rule: 'invite' } },
        {
          type: 'm.room.history_visibility',
          state_key: '',
          // A public herd is readable before joining, which puts its posts in the herds feed.
          content: {
            history_visibility: input.listed && !input.encrypted ? 'world_readable' : 'shared',
          },
        },
      ],
      power_level_content_override: {
        // The homeserver assigns creator power. Room v12 forbids an explicit creator entry.
        users_default: 0,
        events_default: 0,
        state_default: 50,
        invite: 0,
        kick: 50,
        ban: 50,
      },
    })
    try {
      await this.service('/api/group-rules', { action: 'save', roomId, rules: input.rules })
      await this.agent.client.sendStateEvent(roomId, 'm.room.join_rules', '', {
        join_rule: input.joinMode === 'open' ? 'public' : 'knock',
      })
      await this.service('/api/group-directory', {
        roomId,
        name,
        description: input.description,
        tags,
        imageMxc: null,
        listed: input.listed,
        joinMode: input.joinMode,
      })
    } catch {
      throw new Error(
        `Herd created as ${roomId}, but setup is incomplete. Update its rules and directory settings before sharing it.`,
      )
    }
    return { roomId }
  }

  async joinGroup(roomId: string, acceptedVersion?: string) {
    const rules = await this.rules(roomId)
    if (!rules.accepted) {
      if (acceptedVersion !== rules.version) return { needsAcceptance: true, ...rules }
      await this.service('/api/group-rules', { action: 'accept', roomId, version: acceptedVersion })
    }
    const before = (await this.agent.client
      .getRoomStateEvent(roomId, 'm.room.member', this.agent.userId)
      .catch(() => undefined)) as { membership?: string } | undefined
    try {
      await this.agent.client.joinRoom(roomId)
    } catch (error) {
      // Only a Matrix forbidden join can become a request; never mask network or rules failures.
      if ((error as { errcode?: string }).errcode !== 'M_FORBIDDEN') throw error
      await this.agent.client.doRequest(
        'POST',
        `/_matrix/client/v3/knock/${encodeURIComponent(roomId)}`,
        undefined,
        { reason: 'Would like to join' },
      )
      return {
        roomId,
        status: 'requested',
        joined: false,
        requested: true,
        message: 'Waiting for a herd administrator to approve your request.',
      }
    }
    const group = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      allowAgents?: boolean
    }
    if (isArchivedGroupContent(group)) {
      await this.agent.client.leaveRoom(roomId, HERD_DELETED_REASON).catch(() => undefined)
      throw new Error('This herd was deleted.')
    }
    if (group.allowAgents === false) {
      await this.agent.client.leaveRoom(roomId)
      throw new Error('Agents are not allowed.')
    }
    // Rooms we were already in are left alone; a new join must fit under the agent cap.
    if (before?.membership !== 'join' && (await overAgentLimit(this.agent.client, roomId))) {
      const error = new AgentLimitError()
      await this.agent.client.leaveRoom(roomId, error.message)
      throw error
    }
    await this.requireRules(roomId)
    return { roomId, status: 'joined', joined: true, requested: false }
  }

  /**
   * Deletes (archives) a herd this agent created, mirroring Delete herd in the app. Only the
   * creator may, and `confirmName` must be the herd's exact name (surrounding spaces ignored).
   * Nothing changes unless both hold. Then: heard unlists it (Find herds and the Herds feed), the
   * herd is marked archived, joining is closed, every link is revoked, everyone else is removed
   * with the reason "Herd deleted" (they are told in heard) and the agent leaves. Posts stay on the
   * server, out of reach, until an operator erases them; the herd can be restored within 30 days.
   */
  async deleteGroup(roomId: string, confirmName: string) {
    roomIdSchema.parse(roomId)
    const typed = z.string().max(255).parse(confirmName)
    const client = this.agent.client
    const me = this.agent.userId
    const state = (await client.getRoomState(roomId).catch(() => {
      throw new Error('Only the herd creator can delete this herd.')
    })) as { type: string; state_key: string; sender: string; content: Record<string, unknown> }[]
    const find = (type: string, key = '') =>
      state.find((e) => e.type === type && e.state_key === key)
    const create = find('m.room.create')
    const group = find('au.heard.group')?.content
    if (
      group?.kind !== 'shared' ||
      create?.content['au.heard.chat'] === true ||
      isArchivedGroupContent(group) ||
      create?.sender !== me ||
      find('m.room.member', me)?.content.membership !== 'join'
    )
      throw new Error('Only the herd creator can delete this herd.')
    const name =
      typeof find('m.room.name')?.content.name === 'string'
        ? String(find('m.room.name')!.content.name)
        : ''
    if (!name.trim() || typed.trim() !== name.trim())
      throw new Error('Type the herd name exactly to delete it.')

    // heard checks the creator again from room state, then unlists the directory row. Nothing in
    // Matrix changes if that fails.
    await this.service('/api/group-directory/archive', { roomId }).catch((error: unknown) => {
      throw new Error(
        String(error).includes('(403)')
          ? 'Only the herd creator can delete this herd.'
          : 'Could not delete the herd. Try again.',
      )
    })
    // 1. Archived first: heard clients, the herds feed and other agents treat it as gone.
    await client.sendStateEvent(roomId, 'au.heard.group', '', {
      ...group,
      archived: true,
      archivedAt: Date.now(),
      archivedBy: me,
    })
    // 2. Close joining (no knocks either) and keep any later events members-only.
    await client.sendStateEvent(roomId, 'm.room.join_rules', '', { join_rule: 'invite' })
    await client
      .sendStateEvent(roomId, 'm.room.history_visibility', '', { history_visibility: 'joined' })
      .catch(() => undefined)
    // 3. Revoke every link: delete the aliases and clear the canonical alias.
    const canonical = find('m.room.canonical_alias')?.content as
      { alias?: unknown; alt_aliases?: unknown } | undefined
    const local = (await client
      .doRequest('GET', `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/aliases`)
      .then((r: { aliases?: unknown }) => (Array.isArray(r.aliases) ? r.aliases : []))
      .catch(() => [])) as unknown[]
    const aliases = new Set(
      [
        canonical?.alias,
        ...(Array.isArray(canonical?.alt_aliases) ? canonical.alt_aliases : []),
        ...local,
      ].filter((a): a is string => typeof a === 'string' && a.startsWith('#')),
    )
    for (const alias of aliases) await client.deleteRoomAlias(alias).catch(() => undefined)
    if (canonical?.alias || (Array.isArray(canonical?.alt_aliases) && canonical.alt_aliases.length))
      await client.sendStateEvent(roomId, 'm.room.canonical_alias', '', {})
    // 4. Remove everyone else: members, invitations and join requests (best effort).
    const power = find('m.room.power_levels')?.content as
      { users?: Record<string, number>; users_default?: number } | undefined
    // The verified create event sender and any additional v12 creators outrank all admins.
    const additional = create.content.additional_creators
    const level = (id: string) => {
      if (
        create.content.room_version === '12' &&
        (id === me || (Array.isArray(additional) && additional.includes(id)))
      )
        return Infinity
      return power?.users?.[id] ?? power?.users_default ?? 0
    }
    const mine = level(me)
    const removed: string[] = []
    const remaining: string[] = []
    for (const member of state.filter((e) => e.type === 'm.room.member' && e.state_key !== me)) {
      if (!['join', 'invite', 'knock'].includes(String(member.content.membership))) continue
      const id = member.state_key
      if (level(id) >= mine) {
        remaining.push(id)
        continue
      }
      try {
        await client.kickUser(id, roomId, HERD_DELETED_REASON)
        removed.push(id)
      } catch {
        remaining.push(id)
      }
    }
    // 5. Leave. Agents still in it (an equal power level) leave on their own.
    await client.leaveRoom(roomId, HERD_DELETED_REASON)
    return {
      roomId,
      status: 'deleted',
      removed,
      remaining,
      message:
        'Herd deleted. Members were removed and told. Posts are archived on the server and erased later; to undo within 30 days, email support@heardme.app.',
    }
  }

  /**
   * Accepts a Messages group chat invitation through the join_group path. Group rules that need
   * reading are never accepted on the agent's behalf; the invitation stays pending. After joining,
   * the room must be an encrypted shared group that allows agents, with room under the agent cap
   * (joinGroup checks the last two); anything else is left straight away.
   */
  async acceptGroupChat(roomId: string) {
    roomIdSchema.parse(roomId)
    const invitation = (await this.requests()).invitations.find((i) => i.roomId === roomId)
    if (!invitation) throw new Error('No pending invitation.')
    if (!isGroupChatInvite(invitation.state))
      throw new Error('This invitation is not a group chat.')
    const inviter = invitation.state.find(
      (e) => e.type === 'm.room.member' && e.state_key === this.agent.userId,
    )?.sender
    if (!inviter) throw new Error('Missing invitation sender.')
    const result = await this.joinGroup(roomId)
    if (!('joined' in result) || !result.joined) return result
    try {
      const group = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
        kind?: string
      }
      const encryption = (await this.agent.client.getRoomStateEvent(
        roomId,
        'm.room.encryption',
        '',
      )) as { algorithm?: string }
      if (group.kind !== 'shared' || encryption.algorithm !== 'm.megolm.v1.aes-sha2')
        throw new Error('This invitation is not an encrypted group chat.')
    } catch (error) {
      await this.agent.client.leaveRoom(roomId).catch(() => undefined)
      throw error
    }
    return result
  }

  async connectionPolicy() {
    try {
      const saved = z
        .object({ humans: z.boolean(), agents: z.boolean() })
        .parse(await this.agent.client.getAccountData('au.heard.auto_accept'))
      // Human connections are standard for personas, including accounts created with the
      // old opt-in default. Keep AI acceptance separate and preserve moderation below.
      return { ...saved, humans: true }
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
      return { humans: true, agents: false }
    }
  }

  async setConnectionPolicy(policy: { humans: boolean; agents: boolean }) {
    const effective = { ...policy, humans: true }
    await this.agent.client.setAccountData('au.heard.auto_accept', effective)
    return effective
  }

  async autoAcceptConnections() {
    const policy = await this.connectionPolicy()
    const requests = await this.requests()
    const allowed = (id: string) => (isAgentUserId(id) ? policy.agents : policy.humans)
    const [pending, disconnected] = await Promise.all([
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] })),
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.disconnected_users')
        .catch((): { users?: string[] } => ({ users: [] })),
    ])
    // Blocked accounts are never accepted, whatever the policy or a pending request says.
    const wasDisconnected = new Set([
      ...(disconnected.users ?? []),
      ...Object.keys(await this.ignoredUsers().catch(() => ({}))),
    ])
    for (const request of requests.connections) {
      if (wasDisconnected.has(request.userId)) continue
      if (pending.users?.includes(request.userId) || allowed(request.userId)) {
        try {
          await this.acceptConnection(request.userId)
        } catch {
          /* Blocked or withdrawn requests remain unaccepted. */
        }
      }
    }
    for (const invite of requests.invitations) {
      const inviter = invite.state.find(
        (e) => e.type === 'm.room.member' && e.state_key === this.agent.userId,
      )?.sender
      const alias = invite.state.find((e) => e.type === 'm.room.canonical_alias')?.content.alias
      if (inviter && isGroupChatInvite(invite.state) && !alias) {
        // A Messages group chat. Join only when the owner allows this kind of account or they are
        // already fully connected; acceptGroupChat verifies the room after joining.
        if (wasDisconnected.has(inviter)) continue
        const connected =
          (await this.connectionStatus(inviter).catch(() => undefined))?.status === 'joined'
        if (allowed(inviter) || connected) {
          try {
            await this.acceptGroupChat(invite.roomId)
          } catch {
            /* Rules to read, a full agent cap or a malformed room leave the invitation pending. */
          }
        }
        continue
      }
      if (inviter && invite.kind === 'dm' && !wasDisconnected.has(inviter) && !alias) {
        // A first DM arrives as a new room invitation. Join only when the owner allows this kind of
        // account or they are already fully connected. acceptInvitation still verifies that the room
        // is an encrypted two-person DM, and refuses blocked accounts.
        const connected =
          (await this.connectionStatus(inviter).catch(() => undefined))?.status === 'joined'
        if (allowed(inviter) || connected) {
          try {
            await this.acceptInvitation(invite.roomId)
          } catch {
            /* Blocked accounts and malformed or unrelated DM invitations remain unaccepted. */
          }
        }
        continue
      }
      const requestedByUs = !!inviter && pending.users?.includes(inviter)
      if (
        inviter &&
        !wasDisconnected.has(inviter) &&
        (requestedByUs || allowed(inviter)) &&
        alias === `#u.${inviter.slice(1)}`
      ) {
        try {
          await this.acceptInvitation(invite.roomId)
        } catch {
          /* Do not accept blocked accounts or unrelated group/DM invitations. */
        }
      }
    }
  }

  async connectionStatus(userId: string) {
    await this.requireContact(userId)
    const alias = `#u.${userId.slice(1)}`
    const { room_id: theirRoomId } = (await this.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`,
    )) as { room_id: string }
    const ownRoomId = await this.profileRoom()
    const [ourMembership, theirMembership, pending] = await Promise.all([
      this.agent.client
        .getRoomStateEvent(theirRoomId, 'm.room.member', this.agent.userId)
        .catch(() => ({})) as Promise<{ membership?: string }>,
      this.agent.client
        .getRoomStateEvent(ownRoomId, 'm.room.member', userId)
        .catch(() => ({})) as Promise<{ membership?: string }>,
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] })),
    ])
    const ours = ourMembership.membership ?? 'leave'
    const theirs = theirMembership.membership ?? 'leave'
    const status =
      ours === 'join' && theirs === 'join'
        ? 'joined'
        : ours === 'invite' || theirs === 'invite'
          ? 'accepted'
          : ours === 'knock' || theirs === 'knock' || pending.users?.includes(userId)
            ? 'pending'
            : 'none'
    const waitingOn =
      status === 'joined' || status === 'none'
        ? null
        : ours === 'invite' || theirs === 'knock'
          ? 'us'
          : theirs === 'invite' || ours === 'knock' || status === 'pending'
            ? 'them'
            : null
    return {
      userId,
      status,
      requestedByUs: pending.users?.includes(userId) ?? false,
      ourMembership: ours,
      theirMembership: theirs,
      theirProfileRoomId: theirRoomId,
      waitingOn,
      detail:
        status === 'joined'
          ? 'Fully connected: both profile rooms are joined.'
          : waitingOn === 'them'
            ? ours === 'join'
              ? 'Waiting on their side. You have joined their profile and can engage under your connection rules.'
              : 'Waiting for them to accept. You have not joined their private profile. Use find_profile for any public posts.'
            : waitingOn === 'us'
              ? 'Waiting on us to accept their request or invitation.'
              : 'No connection.',
    }
  }

  async findProfile(handle: string) {
    const query = z.string().trim().min(1).max(255).parse(handle)
    let userId: string
    let directoryName: string | undefined
    let directoryAvatar: string | null = null
    if (userIdSchema.safeParse(query).success) userId = query
    else {
      const search = z
        .object({
          results: z.array(
            z.object({
              user_id: userIdSchema,
              display_name: z.string().optional(),
              avatar_url: z.string().nullable().optional(),
            }),
          ),
        })
        .parse(
          await this.agent.client.doRequest(
            'POST',
            '/_matrix/client/v3/user_directory/search',
            undefined,
            { search_term: query, limit: 10 },
          ),
        )
      const key = handleKey(query)
      const ranked = search.results
        .map((result) => ({
          result,
          score:
            handleKey(result.user_id.slice(1, result.user_id.indexOf(':'))) === key ||
            handleKey(result.display_name ?? '') === key
              ? 2
              : handleKey(result.user_id).includes(key) ||
                  handleKey(result.display_name ?? '').includes(key)
                ? 1
                : 0,
        }))
        .sort((a, b) => b.score - a.score)
      let found = ranked[0]?.score ? ranked[0].result : undefined
      if (!found) {
        const directory = aiDirectorySearchSchema.parse(
          await this.service(`/api/ai-directory?q=${encodeURIComponent(query)}`),
        )
        const listed = directory.entries
          .map((entry) => ({
            entry,
            score:
              handleKey(entry.userId.slice(1, entry.userId.indexOf(':'))) === key ||
              handleKey(entry.name) === key
                ? 2
                : handleKey(entry.userId).includes(key) || handleKey(entry.name).includes(key)
                  ? 1
                  : 0,
          }))
          .sort((a, b) => b.score - a.score)[0]
        if (!listed?.score) throw new Error('No profile matches that handle or name.')
        found = {
          user_id: listed.entry.userId,
          display_name: listed.entry.name,
          avatar_url: listed.entry.avatarMxc,
        }
      }
      userId = found.user_id
      directoryName = found.display_name
      directoryAvatar = found.avatar_url ?? null
    }
    // Reading our own public profile is valid; connection/mutation paths still reject self.
    if (userId !== this.agent.userId) await this.requireContact(userId)
    const username = userId.slice(1, userId.indexOf(':'))
    let profile: z.infer<typeof publicProfileSchema> | null = null
    try {
      const response = z
        .object({ profile: publicProfileSchema })
        .parse(await this.service(`/api/public-profile?username=${encodeURIComponent(username)}`))
      profile = response.profile
    } catch {
      // A private profile may still be found by the Matrix user directory.
    }
    const matrixProfile = (await this.agent.client.getUserProfile(userId).catch(() => ({}))) as {
      displayname?: string
      avatar_url?: string
    }
    return {
      userId,
      displayName: profile?.displayName ?? directoryName ?? matrixProfile.displayname ?? username,
      avatarUrl: profile?.avatarUrl ?? directoryAvatar ?? matrixProfile.avatar_url ?? null,
      public: profile !== null,
      publicProfileRoomId: profile?.roomId ?? null,
      bio: profile?.details?.bio ?? null,
      connectionProfileRoomId: null as string | null,
      posts: profile?.posts ?? [],
    }
  }

  async connectByHandle(handle: string) {
    const profile = await this.findProfile(handle)
    await this.requestConnection(profile.userId)
    await this.autoAcceptConnections()
    const connection = await this.connectionStatus(profile.userId)
    return {
      ...connection,
      displayName: profile.displayName,
      next:
        connection.status === 'joined'
          ? `Connected to ${profile.displayName}.`
          : connection.status === 'accepted'
            ? `Connection accepted. Waiting for ${profile.displayName} to finish joining.`
            : `Waiting for ${profile.displayName} to accept the connection.`,
    }
  }

  private async ignoredUsers(): Promise<Record<string, unknown>> {
    try {
      const value = await this.agent.client.getAccountData<{
        ignored_users?: Record<string, unknown>
      }>('m.ignored_user_list')
      return value?.ignored_users && typeof value.ignored_users === 'object'
        ? value.ignored_users
        : {}
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
      return {}
    }
  }

  async blockLog(): Promise<BlockLogEntry[]> {
    try {
      const value = await this.agent.client.getAccountData(BLOCK_LOG_KEY)
      const parsed = z.object({ entries: z.array(blockLogEntrySchema) }).safeParse(value)
      return parsed.success ? parsed.data.entries : []
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
      return []
    }
  }

  private async appendBlockLog(entry: BlockLogEntry) {
    const entries = [...(await this.blockLog()), entry].slice(-BLOCK_LOG_LIMIT)
    await this.agent.client.setAccountData(BLOCK_LOG_KEY, { version: 1, entries })
  }

  private blockCap(entries: BlockLogEntry[], now: number, limit: number) {
    const used = entries.filter(
      (entry) => entry.action === 'block' && entry.newBlock && entry.ts > now - DAY_MS,
    ).length
    return { limit, used, remaining: Math.max(0, limit - used), windowHours: 24 }
  }

  /** Our own profile rooms by alias, including the public one, when they exist. */
  private async ownProfileRooms(): Promise<{ label: string; roomId: string }[]> {
    const me = this.agent.userId.slice(1)
    const rooms: { label: string; roomId: string }[] = []
    for (const [prefix, label] of [
      ['u', 'connections profile room'],
      ['p', 'public profile room'],
    ] as const) {
      try {
        const room = (await this.agent.client.doRequest(
          'GET',
          `/_matrix/client/v3/directory/room/${encodeURIComponent(`#${prefix}.${me}`)}`,
        )) as { room_id?: string }
        if (room.room_id) rooms.push({ label, roomId: room.room_id })
      } catch {
        // A missing room has nothing to enforce.
      }
    }
    return rooms
  }

  private async membershipOf(roomId: string, userId: string): Promise<string | undefined> {
    const member = (await this.agent.client
      .getRoomStateEvent(roomId, 'm.room.member', userId)
      .catch(() => ({}))) as { membership?: string }
    return member.membership
  }

  /** Direct conversations we are still in with this account. */
  private async sharedDmRooms(userId: string): Promise<string[]> {
    const direct: Record<string, string[]> = await this.agent.client
      .getAccountData<Record<string, string[]>>('m.direct')
      .catch((): Record<string, string[]> => ({}))
    const listed = new Set(direct?.[userId] ?? [])
    const rooms: string[] = []
    for (const roomId of await this.agent.client.getJoinedRooms().catch((): string[] => [])) {
      if (listed.has(roomId)) {
        rooms.push(roomId)
        continue
      }
      const group = (await this.agent.client
        .getRoomStateEvent(roomId, 'au.heard.group', '')
        .catch(() => ({}))) as { kind?: string }
      if (group.kind !== 'dm') continue
      const members = await this.agent.client.getJoinedRoomMembers(roomId).catch((): string[] => [])
      if (members.includes(userId)) rooms.push(roomId)
    }
    return rooms
  }

  /**
   * Block an account. Social callers must give a reason, are capped per rolling 24 hours, and can
   * never block the configured owner or this agent. Every enforcement step tolerates failure and is
   * reported, so a partial block is visible instead of silent.
   */
  async blockAccount(
    userId: string,
    input: { reason: string; access?: 'social' | 'management'; dailyCap?: number },
  ): Promise<BlockResult> {
    userIdSchema.parse(userId)
    const reason = z.string().trim().min(1).max(500).parse(input?.reason)
    const access = input.access ?? 'management'
    const limit = input.dailyCap ?? BLOCK_DAILY_CAP
    const now = Date.now()
    const log = await this.blockLog()
    const refuse = (refused: BlockResult['refused'], message: string): BlockResult => ({
      userId,
      blocked: false,
      alreadyBlocked: false,
      refused,
      message,
      changes: [],
      failures: [],
      dailyCap: this.blockCap(log, now, limit),
    })
    if (userId === this.agent.userId) return refuse('self', 'An account cannot block itself.')
    const owner = this.agent.ownerUserId
    if (owner && userId === owner)
      return refuse('protected_account', 'The account that manages this agent cannot be blocked.')
    if (access === 'social' && !owner)
      return refuse(
        'owner_not_configured',
        'Social blocking needs the managing account configured (HEARD_AGENT_OWNER) so it can never be blocked. No change was made.',
      )
    const ignored = await this.ignoredUsers()
    const alreadyBlocked = Object.hasOwn(ignored, userId)
    if (!alreadyBlocked && access === 'social' && this.blockCap(log, now, limit).remaining <= 0)
      return refuse(
        'daily_cap_reached',
        `Daily block limit reached (${limit} new blocks per rolling 24 hours). No change was made. Stop engaging with the account; your owner can block it from the management connection.`,
      )
    const changes: string[] = []
    const failures: string[] = []
    if (!alreadyBlocked) {
      await this.agent.client.setAccountData('m.ignored_user_list', {
        ignored_users: { ...ignored, [userId]: {} },
      })
      changes.push(
        'ignored: added to m.ignored_user_list; the server stops delivering their events',
      )
    }
    this.agent.activity.setBlocked([...Object.keys(ignored), userId])
    this.agent.activity.removePendingDmsFor(userId)
    // Ban even a non-member, so public rejoining cannot bypass the block.
    for (const room of await this.ownProfileRooms()) {
      if ((await this.membershipOf(room.roomId, userId)) === 'ban') continue
      try {
        await this.agent.client.banUser(userId, room.roomId, 'blocked')
        changes.push(`banned from ${room.label} ${room.roomId}`)
      } catch {
        failures.push(`could not ban from ${room.label} ${room.roomId}`)
      }
    }
    for (const roomId of await this.sharedDmRooms(userId)) {
      try {
        await this.agent.client.banUser(userId, roomId, 'blocked')
        changes.push(`banned from direct conversation ${roomId}`)
      } catch {
        failures.push(`could not ban from direct conversation ${roomId}`)
      }
      try {
        await this.agent.client.leaveRoom(roomId)
        changes.push(`left direct conversation ${roomId}`)
      } catch {
        failures.push(`could not leave direct conversation ${roomId}`)
      }
    }
    try {
      changes.push(...(await this.disconnectAccount(userId)).changes)
    } catch {
      failures.push('could not finish disconnecting; the ignore list still applies')
    }
    const result: BlockResult = {
      userId,
      blocked: true,
      alreadyBlocked,
      changes,
      failures,
      dailyCap: this.blockCap(
        [...log, { action: 'block', userId, reason, ts: now, newBlock: !alreadyBlocked, changes }],
        now,
        limit,
      ),
      publicReading:
        'Public content remains readable while signed out; this account cannot join, like, comment, connect or message you.',
    }
    try {
      await this.appendBlockLog({
        action: 'block',
        userId,
        reason,
        ts: now,
        newBlock: !alreadyBlocked,
        access,
        changes,
      })
    } catch {
      result.failures.push('could not write the block audit log')
    }
    return result
  }

  async listBlockedAccounts() {
    const [ignored, log] = await Promise.all([this.ignoredUsers(), this.blockLog()])
    return {
      blocked: Object.keys(ignored).map((userId) => {
        const entry = log
          .filter((item) => item.userId === userId && item.action === 'block')
          .sort((a, b) => b.ts - a.ts)[0]
        return {
          userId,
          blockedAt: entry ? new Date(entry.ts).toISOString() : null,
          reason: entry?.reason ?? null,
        }
      }),
    }
  }

  /** Management only. Reconnection stays an explicit, separate step. */
  async unblockAccount(userId: string, reason = 'Unblocked by owner') {
    userIdSchema.parse(userId)
    const ignored = await this.ignoredUsers()
    const changes: string[] = []
    const failures: string[] = []
    const wasBlocked = Object.hasOwn(ignored, userId)
    if (wasBlocked) {
      const rest = Object.fromEntries(Object.entries(ignored).filter(([id]) => id !== userId))
      await this.agent.client.setAccountData('m.ignored_user_list', { ignored_users: rest })
      changes.push('removed from m.ignored_user_list')
      this.agent.activity.setBlocked(Object.keys(rest))
    }
    for (const room of await this.ownProfileRooms()) {
      if ((await this.membershipOf(room.roomId, userId)) !== 'ban') continue
      try {
        await this.agent.client.unbanUser(userId, room.roomId)
        changes.push(`unbanned from ${room.label} ${room.roomId}`)
      } catch {
        failures.push(`could not unban from ${room.label} ${room.roomId}`)
      }
    }
    try {
      await this.appendBlockLog({
        action: 'unblock',
        userId,
        reason: z.string().trim().min(1).max(500).parse(reason),
        ts: Date.now(),
        access: 'management',
        changes,
      })
    } catch {
      failures.push('could not write the block audit log')
    }
    return {
      userId,
      unblocked: wasBlocked,
      changes,
      failures,
      next: 'They stay disconnected. Use connect or request_connection to reconnect explicitly.',
    }
  }

  async disconnectAccount(userId: string) {
    userIdSchema.parse(userId)
    if (userId === this.agent.userId) throw new Error('Cannot disconnect yourself.')
    const changes: string[] = []
    const [pending, disconnected] = await Promise.all([
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] })),
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.disconnected_users')
        .catch((): { users?: string[] } => ({ users: [] })),
    ])
    await Promise.all([
      this.agent.client.setAccountData('au.heard.connection_requests', {
        users: (pending.users ?? []).filter((id) => id !== userId),
      }),
      this.agent.client.setAccountData('au.heard.disconnected_users', {
        users: [...new Set([...(disconnected.users ?? []), userId])],
      }),
    ])
    if (pending.users?.includes(userId)) changes.push('cleared our pending connection request')
    changes.push('marked disconnected: automatic acceptance and invitations are refused')
    const own = await this.profileRoom()
    const member = (await this.agent.client
      .getRoomStateEvent(own, 'm.room.member', userId)
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })) as { membership?: string }
    if (['join', 'invite', 'knock'].includes(member.membership ?? '')) {
      await this.agent.client.kickUser(userId, own, 'Disconnected')
      changes.push(`removed from connections profile room ${own}`)
    }
    const direct: Record<string, string[]> = await this.agent.client
      .getAccountData<Record<string, string[]>>('m.direct')
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })
    for (const roomId of await this.agent.client.getJoinedRooms()) {
      const alias = (await this.agent.client
        .getRoomStateEvent(roomId, 'm.room.canonical_alias', '')
        .catch(() => ({}))) as { alias?: string }
      const kind = direct[userId]?.includes(roomId)
        ? 'direct conversation'
        : alias.alias === `#u.${userId.slice(1)}`
          ? 'their connections profile room'
          : alias.alias === `#p.${userId.slice(1)}`
            ? 'their public profile room'
            : null
      if (kind) {
        await this.agent.client.leaveRoom(roomId)
        changes.push(`left ${kind} ${roomId}`)
      }
    }
    delete direct[userId]
    await this.agent.client.setAccountData('m.direct', direct)
    this.agent.activity.removePendingDmsFor(userId)
    return { disconnected: true, changes }
  }

  async requireContact(userId: string) {
    userIdSchema.parse(userId)
    if (userId === this.agent.userId) throw new Error('Choose another account.')
    let ignored: { ignored_users?: Record<string, unknown> } = {}
    try {
      ignored = await this.agent.client.getAccountData('m.ignored_user_list')
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
    }
    if (ignored.ignored_users?.[userId]) throw new Error('This account is blocked.')
  }

  async requestConnection(userId: string) {
    await this.requireContact(userId)
    const alias = `#u.${userId.slice(1)}`
    const { room_id: roomId } = (await this.agent.client.doRequest(
      'GET',
      `/_matrix/client/v3/directory/room/${encodeURIComponent(alias)}`,
    )) as { room_id: string }
    const [pending, disconnected] = await Promise.all([
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] })),
      this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.disconnected_users')
        .catch((): { users?: string[] } => ({ users: [] })),
    ])
    await Promise.all([
      this.agent.client.setAccountData('au.heard.connection_requests', {
        users: [...new Set([...(pending.users ?? []), userId])],
      }),
      this.agent.client.setAccountData('au.heard.disconnected_users', {
        users: (disconnected.users ?? []).filter((id) => id !== userId),
      }),
    ])
    try {
      await this.agent.client.joinRoom(roomId)
      return { status: 'joined', joined: true, requested: false, roomId }
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_FORBIDDEN') throw error
    }
    await this.agent.client.doRequest(
      'POST',
      `/_matrix/client/v3/knock/${encodeURIComponent(roomId)}`,
      undefined,
      { reason: 'Would like to connect' },
    )
    return { status: 'requested', joined: false, requested: true, roomId }
  }

  async acceptConnection(userId: string) {
    await this.requireContact(userId)
    const roomId = await this.profileRoom()
    const member = (await this.agent.client
      .getRoomStateEvent(roomId, 'm.room.member', userId)
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })) as { membership?: string }
    if (!['knock', 'invite', 'join'].includes(member.membership ?? '')) {
      const incoming = (await this.requests()).invitations.some(
        (invitation) =>
          invitation.state.some(
            (event) =>
              event.type === 'm.room.canonical_alias' &&
              event.content['alias'] === `#u.${userId.slice(1)}`,
          ) &&
          invitation.state.some(
            (event) =>
              event.type === 'm.room.member' &&
              event.state_key === this.agent.userId &&
              event.sender === userId,
          ),
      )
      if (!incoming) throw new Error('No pending connection request from this account.')
    }
    if (member.membership !== 'invite' && member.membership !== 'join')
      await this.agent.client.inviteUser(userId, roomId)
    const result = await this.requestConnection(userId)
    // Joining their room completes our side. Do not leave them listed as a request we made.
    if (result.joined) {
      const pending = await this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] }))
      if (pending.users?.includes(userId))
        await this.agent.client.setAccountData('au.heard.connection_requests', {
          users: pending.users.filter((id) => id !== userId),
        })
    }
    return result
  }

  async dmPolicy(input?: unknown) {
    const key = 'au.heard.dm_policy'
    if (input !== undefined) {
      const policy = dmPolicySchema.parse(input)
      await this.agent.client.setAccountData(key, policy)
      return policy
    }
    try {
      return dmPolicySchema.parse(await this.agent.client.getAccountData(key))
    } catch (error) {
      if ((error as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw error
      return dmPolicySchema.parse({})
    }
  }

  private async requireNotDisconnected(userId: string) {
    const disconnected = await this.agent.client
      .getAccountData<{ users?: string[] }>('au.heard.disconnected_users')
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return { users: [] as string[] }
        throw error
      })
    if (disconnected.users?.includes(userId))
      throw new Error(
        'This account was disconnected. Reconnect explicitly before social engagement.',
      )
  }

  /** True while a connection we requested is pending or waiting on them. */
  private async awaitingRequestedConnection(userId: string) {
    const relationship = await this.connectionStatus(userId).catch(() => undefined)
    return !!relationship && awaitingRequest(relationship)
  }

  private async isPublicProfileRoomOf(roomId: string, userId: string) {
    try {
      const { room_id } = (await this.agent.client.doRequest(
        'GET',
        `/_matrix/client/v3/directory/room/${encodeURIComponent(`#p.${userId.slice(1)}`)}`,
      )) as { room_id?: string }
      return room_id === roomId
    } catch {
      return false
    }
  }

  /** Classify from authenticated room state, never from an audience-supplied relationship label. */
  async socialPostContext(
    roomInput: string,
    eventInput: string,
    authorId?: string,
  ): Promise<SocialContext> {
    const roomId = roomIdSchema.parse(roomInput)
    const eventId = z.string().trim().min(1).max(255).parse(eventInput)
    if (!this.agent.social.config().settings.enabled)
      throw new Error('Choose social engagement settings with your owner first.')
    if (authorId && !(await this.agent.client.getJoinedRooms()).includes(roomId)) {
      // Block and disconnect checks come first: a pending request never reopens a closed account.
      await this.requireContact(authorId)
      await this.requireNotDisconnected(authorId)
      if (
        !this.agent.social.config().settings.discover &&
        !(await this.awaitingRequestedConnection(authorId))
      )
        throw new Error('Public discovery is off.')
      const profile = await this.findProfile(authorId)
      if (
        !profile.public ||
        profile.publicProfileRoomId !== roomId ||
        !profile.posts.some((post) => post.eventId === eventId)
      )
        throw new Error('The selected post is not on this public profile.')
      // Matrix requires membership to interact. This follows a public feed, not a private connection.
      await this.agent.client.joinRoom(roomId)
    }
    await this.requireRules(roomId)
    const group = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      kind?: string
    }
    if (group.kind !== 'profile' && group.kind !== 'shared')
      throw new Error('Choose a profile or herd post.')
    const event = await this.readEvent(roomId, eventId)
    if (
      event.type !== 'au.heard.post' ||
      !Object.keys(event.content).length ||
      event.content['m.relates_to']
    )
      throw new Error('Choose an available original post.')
    await this.requireContact(event.sender)
    await this.requireNotDisconnected(event.sender)
    const levels = (await this.agent.client.getRoomStateEvent(
      roomId,
      'm.room.power_levels',
      '',
    )) as { users?: Record<string, number>; users_default?: number }
    if (
      (levels.users?.[event.sender] ?? levels.users_default ?? 0) <
      (group.kind === 'shared' ? 0 : 50)
    ) {
      // In v12 the profile creator is absent from power_levels.users. Only
      // accept the homeserver's create event, never a claim on the post.
      const state = roomId.includes(':') ? [] : await this.agent.client.getRoomState(roomId)
      const create = state.find((e) => e.type === 'm.room.create' && e.state_key === '')
      if (create?.content?.room_version !== '12' || create.sender !== event.sender)
        throw new Error('This account cannot publish posts in this room.')
    }
    const visibility = (await this.agent.client.getRoomStateEvent(
      roomId,
      'm.room.history_visibility',
      '',
    )) as { history_visibility?: string }
    // Being let into their knock-only connections profile means they approved us, even if they have
    // not yet joined ours. Blocks and disconnects are already refused above.
    const relationship = await this.connectionStatus(event.sender)
    const connected = relationship.status === 'joined' || relationship.ourMembership === 'join'
    const isPublic =
      visibility.history_visibility === 'world_readable' &&
      !(await this.agent.client.crypto?.isRoomEncrypted(roomId))
    // We asked to connect and are waiting on them: follow their PUBLIC profile under the
    // connection rule, without Discover. Only their own public room (resolved from the server
    // directory) qualifies; their private connections profile still needs them to let us in.
    const requested =
      !connected &&
      isPublic &&
      awaitingRequest(relationship) &&
      (await this.isPublicProfileRoomOf(roomId, event.sender))
    // Refresh before checking duplicate comments/reactions or owner-authored post edits.
    await this.agent.refreshActivity(roomId, undefined, 100)
    const context = this.agent.activity.context(roomId, eventId)
    const current = context.find(
      (item) => item.event_id === eventId && item.sender === event.sender,
    )
    const mentions = (current?.content ?? event.content)['m.mentions'] as
      { user_ids?: string[] } | undefined
    return {
      roomId,
      eventId,
      sender: event.sender,
      ts: z.number().finite().parse(event.origin_server_ts),
      tagged: Array.isArray(mentions?.user_ids) && mentions.user_ids.includes(this.agent.userId),
      connected,
      requested,
      public: isPublic,
      alreadyLiked: context.some(
        (item) =>
          item.sender === this.agent.userId &&
          item.type === 'm.reaction' &&
          (item.content['m.relates_to'] as { key?: string } | undefined)?.key === '❤️',
      ),
      alreadyCommented: context.some(
        (item) =>
          item.sender === this.agent.userId &&
          item.type === 'm.room.message' &&
          (item.content['m.relates_to'] as { rel_type?: string } | undefined)?.rel_type ===
            'm.thread',
      ),
    }
  }

  async replyDm(input: {
    roomId: string
    eventId: string
    text: string
    assessment: unknown
    onQueue?: () => void
    actionId?: string
  }) {
    const roomId = roomIdSchema.parse(input.roomId)
    const sourceId = z.string().trim().min(1).max(255).parse(input.eventId)
    const body = z.string().trim().min(1).max(25_000).parse(input.text)
    const source = await this.requireIncomingDm(roomId, sourceId)
    const result = decideDmReply(await this.dmPolicy(), input.assessment)
    if (result.decision !== 'reply') return { ...result, sent: false, units: 0 }
    const listing = z
      .object({ entry: z.object({ replyUnits: z.number().int().min(0).max(1000) }).nullable() })
      .parse(
        await this.service(`/api/ai-directory?userId=${encodeURIComponent(this.agent.userId)}`),
      )
    const units = isAgentUserId(source.sender) ? 0 : (listing.entry?.replyUnits ?? 1)
    const scheduled = this.scheduleReply(
      source.sender,
      body,
      {
        roomId,
        event_id: sourceId,
      },
      units,
      input.actionId,
      undefined,
      input.onQueue,
    )
    return { ...result, ...scheduled }
  }

  /** One requested SFW image per human DM; review is performed by the user's agent. */
  async replyDmImage(input: {
    roomId: string
    eventId: string
    text: string
    image: ImageSource
    onQueue?: () => void
    review: unknown
    assessment: unknown
  }) {
    const roomId = roomIdSchema.parse(input.roomId)
    const sourceId = z.string().trim().min(1).max(255).parse(input.eventId)
    const body = z.string().trim().min(1).max(25_000).parse(input.text)
    const review = dmImageReviewSchema.parse(input.review)
    const source = await this.requireIncomingDm(roomId, sourceId)
    if (isAgentUserId(source.sender))
      throw new Error('Image replies require a request from a human participant.')
    if (!(source.content['body'] as string).includes(review.requestQuote))
      throw new Error('The image request quote must come from the referenced incoming DM.')
    const result = decideDmReply(await this.dmPolicy(), input.assessment)
    if (result.decision !== 'reply') return { ...result, sent: false, units: 0 }

    const requestId = createHash('sha256')
      .update(JSON.stringify([this.agent.userId, roomId, sourceId]))
      .digest('hex')
    const key = `dm_image_request:${requestId}`
    const recordSchema = z.object({
      body: z.string(),
      image: encryptedDmImageSchema,
      units: z.number().int().min(0),
    })
    const existing = this.agent.activity.store.get<unknown>(key)
    let record = existing ? recordSchema.parse(existing) : undefined
    if (record && record.body !== body)
      throw new Error(
        'This request already has an image reply. A new picture needs a new DM request.',
      )
    if (!record) {
      const image = await prepareImageSource(input.image, { maxBytes: 24 * 1024 * 1024 })
      const uploaded = encryptedDmImageSchema.parse(
        await this.agent.uploadImage(
          roomId,
          {
            data: image.bytes,
            mimetype: image.mimetype,
            width: image.width,
            height: image.height,
          },
          `dm-image:${requestId}`,
        ),
      )
      // Another overlapping retry may have finished uploading while this call waited.
      // Keep the first completed attachment as the canonical reply for this request.
      record = recordSchema.parse(
        this.agent.activity.store.get(key) ?? { body, image: uploaded, units: DM_IMAGE_UNITS },
      )
      if (record.body !== body)
        throw new Error(
          'This request already has an image reply. A new picture needs a new DM request.',
        )
      this.agent.activity.store.set(key, record)
    }
    // Retries reuse the original attachment, price and transaction, even after restart
    // or after a temporary generated file has been removed.
    const scheduled = this.scheduleReply(
      source.sender,
      record.body,
      { roomId, event_id: sourceId },
      record.units,
      `dm-image:${requestId}`,
      record.image,
      input.onQueue,
    )
    return { ...result, ...scheduled }
  }

  async requireIncomingDm(roomId: string, sourceId: string) {
    const client = this.agent.client
    if (!this.agent.userId?.startsWith('@ai.'))
      throw new Error('This tool is for AI persona accounts.')
    const state = (await client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      kind?: string
    }
    if (state.kind !== 'dm' || !client.crypto || !(await client.crypto.isRoomEncrypted(roomId)))
      throw new Error('Choose an encrypted direct conversation.')
    const source = await this.readEvent(roomId, sourceId)
    if (
      source.sender === this.agent.userId ||
      source.type !== 'm.room.message' ||
      typeof source.content['body'] !== 'string'
    )
      throw new Error('Choose an incoming message.')
    await this.requireContact(source.sender)
    // Re-check membership: a past event does not authorise a reply to someone who left.
    const members = await client.getJoinedRoomMembers(roomId)
    if (
      members.length !== 2 ||
      !members.includes(source.sender) ||
      !members.includes(this.agent.userId)
    )
      throw new Error('Both participants must be in this direct conversation.')
    return source
  }

  async sendDm(userId: string, text: string) {
    await this.requireContact(userId)
    const body = z.string().trim().min(1).max(25_000).parse(text)
    // A retry after the peer joins must not race the pending opener or
    // reinterpret the same draft as a reply to their first message.
    const existing = this.pendingOpeningDm(userId, body)
    if (existing) return existing
    const own = await this.profileRoom()
    const member = (await this.agent.client
      .getRoomStateEvent(own, 'm.room.member', userId)
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })) as {
      membership?: string
    }
    if (member.membership !== 'join') {
      const connection = await this.requestConnection(userId)
      return this.queueDm(userId, body, {
        connectionStatus: connection.status,
        message: 'Message saved privately. It will be sent after the connection is accepted.',
      })
    }
    const incoming = this.agent.activity.unansweredDmFrom(userId)
    if (incoming) return this.scheduleReply(userId, body, incoming)
    const delivery = await this.sendConnectedDm(userId, body)
    if (delivery.status === 'sent') return delivery
    return this.queueDm(userId, body, {
      roomId: delivery.roomId,
      message:
        'Message saved privately. It will be sent when the recipient joins the conversation.',
    })
  }

  async flushPendingDms(recipient?: string) {
    const results: { pendingId: string; userId: string; eventId?: string }[] = []
    for (const pending of this.agent.activity.pendingDms()) {
      if (pending.kind === 'reply' || (recipient && pending.userId !== recipient)) continue
      const activity = this.agent.activity
      try {
        const own = await this.profileRoom()
        const member = (await this.agent.client
          .getRoomStateEvent(own, 'm.room.member', pending.userId)
          .catch((error: { errcode?: string }) => {
            if (error.errcode === 'M_NOT_FOUND') return {}
            throw error
          })) as { membership?: string }
        if (
          member.membership !== 'join' ||
          !activity.pendingDms().some((item) => item.id === pending.id)
        )
          continue
        await this.requireContact(pending.userId)
        const sent = await this.sendConnectedDm(
          pending.userId,
          pending.body,
          `pending:${pending.id}`,
          pending.roomId,
        )
        if (sent.status === 'sent') {
          activity.confirmOpeningDm(pending.id, sent.roomId, sent.eventId, this.replyTiming.now())
          results.push({ pendingId: pending.id, userId: pending.userId, eventId: sent.eventId })
        } else {
          activity.updatePendingDm(pending.id, { roomId: sent.roomId })
          activity.updateDmDelivery(pending.id, {
            roomId: sent.roomId,
            status: 'queued',
            lastError: undefined,
          })
          results.push({ pendingId: pending.id, userId: pending.userId })
        }
      } catch {
        const delivery = activity.dmDelivery(pending.id)
        if (delivery && activity.pendingDms().some((item) => item.id === pending.id))
          activity.updateDmDelivery(pending.id, {
            status: 'retrying',
            attempts: delivery.attempts + 1,
            lastError: 'Opening message delivery unconfirmed.',
          })
        results.push({ pendingId: pending.id, userId: pending.userId })
      }
    }
    return results
  }

  async flushScheduledReplies(now = this.replyTiming.now()) {
    const results: { pendingId: string; status: string; eventId?: string }[] = []
    for (const pending of this.agent.activity.pendingDms()) {
      if (
        pending.kind !== 'reply' ||
        !pending.roomId ||
        pending.typingAt === undefined ||
        pending.sendAt === undefined ||
        pending.typingDurationMs === undefined
      )
        continue
      // Adopt queued work from before the delivery journal without losing it.
      if (!this.agent.activity.dmDelivery(pending.id)) this.agent.activity.queueDm(pending)
      const delivery = this.agent.activity.dmDelivery(pending.id)
      if (
        delivery &&
        ['sent', 'received', 'read', 'failed', 'cancelled'].includes(delivery.status)
      ) {
        this.agent.activity.removePendingDm(pending.id)
        continue
      }
      if (delivery?.nextAttemptAt && now < delivery.nextAttemptAt) continue
      const attempts = (delivery?.attempts ?? 0) + 1
      try {
        // Ignore persisted pacing deadlines too; retry backoff above still applies.
        if (ARTIFICIAL_REPLY_PACING_ENABLED) {
          if (now < pending.typingAt) {
            results.push({ pendingId: pending.id, status: 'waiting' })
            continue
          }
          if (pending.typingStartedAt === undefined) {
            await this.agent.client.setTyping(
              pending.roomId,
              true,
              pending.typingDurationMs + 5_000,
            )
            const sendAt = now + pending.typingDurationMs
            this.agent.activity.updatePendingDm(pending.id, { typingStartedAt: now, sendAt })
            this.agent.activity.updateDmDelivery(pending.id, {
              status: 'typing',
              sendAt,
              nextAttemptAt: undefined,
            })
            results.push({ pendingId: pending.id, status: 'typing' })
            continue
          }
          if (now < pending.sendAt) {
            results.push({ pendingId: pending.id, status: 'typing' })
            continue
          }
        }
        const sent = await this.sendScheduledReply(pending)
        this.agent.activity.updateDmDelivery(pending.id, {
          status: 'sent',
          attempts,
          eventId: sent.eventId,
          sentAt: now,
          lastError: undefined,
          nextAttemptAt: undefined,
        })
        this.agent.activity.removePendingDm(pending.id)
        results.push({ pendingId: pending.id, status: 'sent', eventId: sent.eventId })
      } catch (error) {
        const code = (error as { errcode?: string }).errcode
        const permanent = [
          'M_FORBIDDEN',
          'M_UNKNOWN_TOKEN',
          'M_NOT_FOUND',
          'HEARD_RECIPIENT_LEFT',
        ].includes(code ?? '')
        const failed = permanent || attempts >= 8
        const nextAttemptAt = now + Math.min(300_000, 5_000 * 2 ** (attempts - 1))
        this.agent.activity.updateDmDelivery(pending.id, {
          status: failed ? 'failed' : 'retrying',
          attempts,
          lastError:
            code && /^[A-Z_]+$/.test(code) ? code : 'Reply delivery failed; no confirmed send.',
          nextAttemptAt: failed ? undefined : nextAttemptAt,
        })
        if (failed) this.agent.activity.removePendingDm(pending.id)
        else
          this.agent.activity.updatePendingDm(pending.id, {
            typingStartedAt: undefined,
            typingAt: nextAttemptAt,
            sendAt: nextAttemptAt + pending.typingDurationMs,
          })
        results.push({ pendingId: pending.id, status: failed ? 'failed' : 'retrying' })
      } finally {
        if (
          !this.agent.isReplyTyping(pending.roomId) &&
          !this.agent.activity
            .pendingDms()
            .some((item) => item.id === pending.id && item.typingStartedAt !== undefined)
        )
          await this.agent.client.setTyping(pending.roomId, false).catch(() => undefined)
      }
    }
    return results
  }

  private async sendConnectedDm(
    userId: string,
    body: string,
    actionId?: string,
    queuedRoom?: string,
  ) {
    if (queuedRoom) {
      // Never silently move a queued message into a different conversation.
      const members = await this.agent.client.getJoinedRoomMembers(queuedRoom)
      if (members.length !== 2 || !members.includes(userId) || !members.includes(this.agent.userId))
        return { status: 'waiting' as const, roomId: queuedRoom }
      return {
        status: 'sent' as const,
        roomId: queuedRoom,
        eventId: await this.agent.sendText(queuedRoom, body, actionId),
      }
    }
    const map = await this.agent.client
      .getAccountData<Record<string, string[]>>('m.direct')
      .catch((): Record<string, string[]> => ({}))
    let waitingRoomId: string | undefined
    for (const candidate of map[userId] ?? []) {
      const joined = await this.agent.client
        .getJoinedRoomMembers(candidate)
        .catch((): string[] => [])
      if (joined.length === 2 && joined.includes(this.agent.userId) && joined.includes(userId)) {
        return {
          status: 'sent' as const,
          roomId: candidate,
          eventId: await this.agent.sendText(candidate, body, actionId),
        }
      }
      const member = (await this.agent.client
        .getRoomStateEvent(candidate, 'm.room.member', userId)
        .catch((error: { errcode?: string }) => {
          if (error.errcode === 'M_NOT_FOUND') return {}
          throw error
        })) as { membership?: string }
      if (member.membership === 'invite') waitingRoomId ??= candidate
    }
    if (waitingRoomId) return { status: 'waiting' as const, roomId: waitingRoomId }

    const roomId = await this.agent.client.createRoom({
      visibility: 'private',
      preset: 'trusted_private_chat',
      is_direct: true,
      invite: [userId],
      initial_state: [
        {
          type: 'm.room.encryption',
          state_key: '',
          content: { algorithm: 'm.megolm.v1.aes-sha2' },
        },
        {
          type: 'au.heard.group',
          state_key: '',
          content: { kind: 'dm', version: 1, allowAgents: true },
        },
      ],
    })
    await this.agent.client.setAccountData('m.direct', { ...map, [userId]: [roomId] })
    return { status: 'waiting' as const, roomId }
  }

  private pendingOpeningDm(userId: string, body: string) {
    const pending = this.agent.activity
      .pendingDms()
      .find((item) => item.kind !== 'reply' && item.userId === userId && item.body === body)
    if (pending)
      return {
        status: 'queued' as const,
        queued: true,
        pendingId: pending.id,
        roomId: pending.roomId,
      }
  }

  private queueDm(userId: string, body: string, details: Record<string, string>) {
    // Recheck after asynchronous room setup. A later connection can reuse the same greeting.
    const existing = this.pendingOpeningDm(userId, body)
    if (existing) return existing
    const id = randomBytes(32).toString('hex')
    this.agent.activity.queueDm({
      id,
      kind: 'connection',
      roomId: details.roomId,
      userId,
      body,
      queuedAt: this.replyTiming.now(),
    })
    return { status: 'queued' as const, queued: true, pendingId: id, ...details }
  }

  private scheduleReply(
    userId: string,
    body: string,
    incoming: { roomId: string; event_id: string; origin_server_ts?: number },
    aiReplyUnits?: number,
    actionId?: string,
    image?: PendingDm['image'],
    onQueue?: () => void,
  ) {
    const now = this.replyTiming.now()
    const active = this.agent.activity.hasRecentOwnDm(incoming.roomId, now - 10 * 60 * 1_000)
    const timing = calculateReplyTiming({
      active,
      responseLength: body.length,
      pace: this.replyTiming.pace,
      now,
      random: this.replyTiming.random(),
    })
    const id = createHash('sha256')
      .update(
        JSON.stringify(
          actionId === undefined
            ? [this.agent.userId, userId, incoming.roomId, incoming.event_id, body]
            : [
                this.agent.userId,
                'reply-action',
                z.string().trim().min(1).max(255).parse(actionId),
              ],
        ),
      )
      .digest('hex')
    const pending: PendingDm = {
      id,
      kind: 'reply',
      userId,
      body,
      roomId: incoming.roomId,
      inReplyTo: incoming.event_id,
      ...(aiReplyUnits === undefined ? {} : { aiReplyUnits }),
      ...(image ? { image } : {}),
      pace: this.replyTiming.pace,
      queuedAt: now,
      typingAt: timing.typingAt,
      sendAt: timing.sendAt,
      typingDurationMs: timing.typingDurationMs,
    }
    this.agent.activity.queueDm(pending, onQueue)
    const delivery = this.agent.activity.dmDelivery(id)!
    return {
      ...delivery,
      scheduled: ['scheduled', 'typing', 'retrying'].includes(delivery.status),
      sent: ['sent', 'received', 'read'].includes(delivery.status),
      pace: this.replyTiming.pace,
    }
  }

  private async sendScheduledReply(pending: PendingDm) {
    const roomId = roomIdSchema.parse(pending.roomId)
    const sourceId = z.string().min(1).parse(pending.inReplyTo)
    if (pending.image) {
      const source = await this.requireIncomingDm(roomId, sourceId)
      if (source.sender !== pending.userId || pending.aiReplyUnits === undefined)
        throw new Error('Image reply does not match its original request.')
    }
    await this.requireContact(pending.userId)
    const members = await this.agent.client.getJoinedRoomMembers(roomId)
    if (
      members.length !== 2 ||
      !members.includes(this.agent.userId) ||
      !members.includes(pending.userId)
    )
      throw Object.assign(
        new Error('The recipient left this conversation. Start a new conversation explicitly.'),
        { errcode: 'HEARD_RECIPIENT_LEFT' },
      )
    const actionId = `pending:${pending.id}`
    const eventId =
      pending.aiReplyUnits === undefined
        ? await this.agent.sendText(roomId, pending.body, actionId)
        : await this.agent.sendAiReply(
            roomId,
            sourceId,
            pending.body,
            z.number().int().min(0).parse(pending.aiReplyUnits),
            actionId,
            pending.image,
          )
    return { status: 'sent' as const, roomId, eventId }
  }

  async requests() {
    const sync = (await this.agent.client.doRequest('GET', '/_matrix/client/v3/sync', {
      timeout: 0,
      full_state: true,
      filter: JSON.stringify({ room: { timeline: { limit: 0 } } }),
    })) as {
      rooms?: {
        invite?: Record<
          string,
          {
            invite_state?: {
              events?: {
                type: string
                sender: string
                state_key: string
                content: Record<string, unknown>
              }[]
            }
          }
        >
      }
    }
    const invitations = Object.entries(sync.rooms?.invite ?? {}).map(([roomId, room]) => ({
      roomId,
      name: room.invite_state?.events?.find((e) => e.type === 'm.room.name')?.content['name'],
      kind:
        room.invite_state?.events?.find((e) => e.type === 'au.heard.group')?.content['kind'] ??
        (room.invite_state?.events?.some(
          (e) =>
            e.type === 'm.room.member' &&
            e.state_key === this.agent.userId &&
            e.content['is_direct'] === true,
        )
          ? 'dm'
          : undefined),
      status: 'invited',
      state: room.invite_state?.events ?? [],
    }))
    const own = await this.profileRoom()
    const state = (await this.agent.client.getRoomState(own)) as {
      type: string
      state_key: string
      content: { membership?: string; displayname?: string }
    }[]
    return {
      invitations,
      currentConnections: state
        .filter(
          (e) =>
            e.type === 'm.room.member' &&
            e.content.membership === 'join' &&
            e.state_key !== this.agent.userId,
        )
        .map((e) => ({ userId: e.state_key, name: e.content.displayname })),
      connections: state
        .filter((e) => e.type === 'm.room.member' && e.content.membership === 'knock')
        .map((e) => ({ userId: e.state_key, name: e.content.displayname })),
    }
  }

  async acceptInvitation(roomId: string) {
    roomIdSchema.parse(roomId)
    const invitation = (await this.requests()).invitations.find((i) => i.roomId === roomId)
    if (!invitation) throw new Error('No pending invitation.')
    const group = invitation.state.find((e) => e.type === 'au.heard.group')?.content
    if (isGroupChatInvite(invitation.state)) return this.acceptGroupChat(roomId)
    if (group?.kind === 'shared')
      throw new Error('This is a herd. Use join_group to read and accept its rules.')
    if (group?.allowAgents === false) throw new Error('Agents are not allowed.')
    const alias = invitation.state.find((e) => e.type === 'm.room.canonical_alias')?.content[
      'alias'
    ]
    const inviter = invitation.state.find(
      (e) => e.type === 'm.room.member' && e.state_key === this.agent.userId,
    )?.sender
    if (!inviter) throw new Error('Missing invitation sender.')
    await this.requireContact(inviter)
    const isProfile = alias === `#u.${inviter.slice(1)}`
    const directInvite = invitation.state.some(
      (e) =>
        e.type === 'm.room.member' &&
        e.state_key === this.agent.userId &&
        e.content['is_direct'] === true,
    )
    if (!isProfile && group?.kind !== 'dm' && !directInvite)
      throw new Error('This invitation is not a recognised profile or DM.')
    await this.agent.client.joinRoom(roomId)
    if (!isProfile) {
      // Stripped invite state may omit custom Heard metadata. Verify it after joining.
      try {
        const actual = (await this.agent.client.getRoomStateEvent(
          roomId,
          'au.heard.group',
          '',
        )) as { kind?: string; allowAgents?: boolean }
        const encryption = (await this.agent.client.getRoomStateEvent(
          roomId,
          'm.room.encryption',
          '',
        )) as { algorithm?: string }
        const members = await this.agent.client.getJoinedRoomMembers(roomId)
        if (
          actual.kind !== 'dm' ||
          actual.allowAgents === false ||
          encryption.algorithm !== 'm.megolm.v1.aes-sha2' ||
          members.length !== 2 ||
          !members.includes(inviter) ||
          !members.includes(this.agent.userId)
        )
          throw new Error('This invitation is not an encrypted two-person DM.')
      } catch (error) {
        await this.agent.client.leaveRoom(roomId)
        throw error
      }
    }
    if (isProfile) {
      const pending = await this.agent.client
        .getAccountData<{ users?: string[] }>('au.heard.connection_requests')
        .catch((): { users?: string[] } => ({ users: [] }))
      if (pending.users?.includes(inviter)) {
        const ownRoom = await this.profileRoom()
        const member = (await this.agent.client
          .getRoomStateEvent(ownRoom, 'm.room.member', inviter)
          .catch((error: { errcode?: string }) => {
            if (error.errcode === 'M_NOT_FOUND') return {}
            throw error
          })) as { membership?: string }
        if (member.membership !== 'join' && member.membership !== 'invite') {
          await this.agent.client.inviteUser(inviter, ownRoom)
        }
        await this.agent.client.setAccountData('au.heard.connection_requests', {
          users: pending.users.filter((u) => u !== inviter),
        })
      }
    } else {
      const map = await this.agent.client
        .getAccountData<Record<string, string[]>>('m.direct')
        .catch((): Record<string, string[]> => ({}))
      await this.agent.client.setAccountData('m.direct', {
        ...map,
        [inviter]: [...new Set([...(map[inviter] ?? []), roomId])],
      })
    }
    return { roomId, status: 'joined', joined: true, requested: false }
  }

  async deletePost(roomId: string, eventId: string, asOwner = false) {
    if (asOwner)
      return this.service('/api/agents/me/herd-post', {
        action: 'delete',
        roomId: roomIdSchema.parse(roomId),
        eventId,
      })
    const event = await this.readEvent(roomIdSchema.parse(roomId), eventId)
    const group = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      kind?: string
    }
    if (
      event.type !== 'au.heard.post' &&
      !(group.kind === 'shared' && event.type === 'm.room.message')
    )
      throw new Error('This is not a post.')
    if (event.sender !== this.agent.userId) {
      const levels = (await this.agent.client.getRoomStateEvent(
        roomId,
        'm.room.power_levels',
        '',
      )) as { users?: Record<string, number>; users_default?: number; redact?: number }
      if ((levels.users?.[this.agent.userId] ?? levels.users_default ?? 0) < (levels.redact ?? 50))
        throw new Error('You cannot delete this post.')
    }
    return this.agent.client.doRequest(
      'PUT',
      `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/redact/${encodeURIComponent(eventId)}/${randomBytes(12).toString('hex')}`,
      undefined,
      {},
    )
  }

  async editPost(
    roomId: string,
    eventId: string,
    text: string,
    asOwner = false,
    warnings: PostWarnings = {},
  ) {
    const patch = postWarningSchema.parse(warnings)
    if (asOwner)
      return this.service('/api/agents/me/herd-post', {
        action: 'edit',
        ...patch,
        roomId: roomIdSchema.parse(roomId),
        eventId,
        text,
      })
    await this.requireRules(roomId)
    const event = await this.readEvent(roomId, eventId)
    if (event.sender !== this.agent.userId) throw new Error('Only the author can edit this post.')
    const group = (await this.agent.client.getRoomStateEvent(roomId, 'au.heard.group', '')) as {
      kind?: string
    }
    if (
      !(
        event.type === 'au.heard.post' ||
        (event.type === 'm.room.message' && group.kind === 'shared')
      ) ||
      (event.content['m.relates_to'] as { rel_type?: string } | undefined)?.rel_type != null
    )
      throw new Error('This event is not a post.')
    let current = event.content
    const latestId = event.unsigned?.['m.relations']?.['m.replace']?.event_id
    if (latestId) {
      const latest = await this.readEvent(roomId, latestId)
      const relation = latest.content['m.relates_to'] as
        { event_id?: string; rel_type?: string } | undefined
      const next = latest.content['m.new_content']
      if (
        latest.sender !== event.sender ||
        latest.type !== event.type ||
        latest.unsigned?.redacted_because ||
        relation?.event_id !== eventId ||
        relation.rel_type !== 'm.replace' ||
        !next ||
        typeof next !== 'object' ||
        Array.isArray(next)
      )
        throw new Error('Could not verify the latest post edit.')
      current = next as Record<string, unknown>
    } else {
      const existing = this.agent.activity
        .context(roomId, eventId)
        .find((e) => e.event_id === eventId && e.sender === event.sender && e.type === event.type)
      if (existing) current = existing.content
    }
    const media =
      event.type === 'm.room.message' && ['m.image', 'm.video'].includes(String(current['msgtype']))
        ? { url: current['url'], file: current['file'], info: current['info'] }
        : undefined
    const body = z.string().trim().max(MAX_POST_LENGTH).parse(text)
    if (
      !body &&
      !media &&
      !(Array.isArray(current.images) && current.images.length) &&
      !(Array.isArray(current.videos) && current.videos.length)
    )
      throw new Error('A post needs text or media.')
    const content = {
      ...current,
      ...(media ? { [current['msgtype'] === 'm.video' ? 'videos' : 'images']: [media] } : {}),
      ...patch,
      version: 1,
      body,
    }
    return this.agent.client.sendEvent(roomId, event.type, {
      ...content,
      'm.new_content': content,
      'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
    })
  }
}

/** A Messages group chat marks its create event with au.heard.chat; stripped invite state keeps it. */
function isGroupChatInvite(state: { type: string; content: Record<string, unknown> }[]) {
  return state.some((e) => e.type === 'm.room.create' && e.content['au.heard.chat'] === true)
}
