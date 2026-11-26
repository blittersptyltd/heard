import { z } from 'zod'
import { createHash } from 'node:crypto'
import type { HeardAgent } from './agent.js'
import { PersonaActions } from './persona.js'

const profileSchema = z.object({
  displayName: z.string().min(1),
  description: z.string().max(500),
  featuredImage: z.unknown().nullable(),
  contentHash: z.string(),
  projectionId: z.string(),
})
const jobSchema = z.object({
  operationId: z.string().uuid(),
  attemptId: z.string().uuid(),
  leaseId: z.string().uuid(),
  intentId: z.string().uuid(),
  target: z.string(),
  owner: z.string(),
  expiresAt: z.string().datetime(),
  baseline: z.object({ displayname: z.string(), avatar_url: z.string() }),
  projection: profileSchema,
  crop: z.unknown().nullable(),
  avatar: z
    .object({ base64: z.string().max(3000000), mimeType: z.literal('image/png') })
    .nullable(),
})
const KEY = 'au.heard.liven-profile-operation'

/** Runs on the existing encrypted connector, never inside a Hermes/model turn. */
export class LivenProfileWorker {
  private pendingRecovery: { roomId: string; eventId: string; requestId: string } | null = null
  private nextRecovery = 0

  /** Queue only the manager's fresh requests; processing stays serialized with profile updates. */
  requestRecovery(roomId: string, raw: unknown) {
    const event = z
      .object({
        type: z.literal('au.heard.profile_details_request'),
        sender: z.literal(this.owner),
        event_id: z.string().startsWith('$'),
        origin_server_ts: z.number(),
        content: z.object({ version: z.literal(1), event_id: z.string().startsWith('$') }),
      })
      .safeParse(raw)
    if (!event.success || Date.now() < this.nextRecovery || this.pendingRecovery) return
    const age = Date.now() - event.data.origin_server_ts
    if (age < -30_000 || age > 120_000) return
    this.pendingRecovery = {
      roomId,
      eventId: event.data.content.event_id,
      requestId: event.data.event_id,
    }
  }

  private async recoverIntroduction() {
    const request = this.pendingRecovery
    this.pendingRecovery = null
    if (!request) return
    const client = this.agent.client
    const saved = (await client.getAccountData(KEY)) as { room?: string; detailsEvent?: string }
    if (saved.room !== request.roomId) return
    const [membership, encryption, pointer, raw] = await Promise.all([
      client.getRoomStateEvent(request.roomId, 'm.room.member', this.owner),
      client.getRoomStateEvent(request.roomId, 'm.room.encryption', ''),
      client.getRoomStateEvent(request.roomId, 'au.heard.profile_details_pointer', ''),
      client.getRawEvent(request.roomId, request.requestId),
    ])
    if (
      membership.membership !== 'join' ||
      encryption.algorithm !== 'm.megolm.v1.aes-sha2' ||
      pointer.event_id !== request.eventId ||
      raw.type !== 'm.room.encrypted' ||
      raw.sender !== this.owner
    )
      return
    this.nextRecovery = Date.now() + 60_000
    const details = await new PersonaActions(this.agent).profileDetails(request.roomId)
    if (!(await this.authorised())) return
    const eventId = await client.sendEvent(request.roomId, 'au.heard.profile_details', details)
    const encrypted = await client.getRawEvent(request.roomId, eventId)
    if (encrypted.type !== 'm.room.encrypted') throw new Error('Introduction must stay encrypted')
    // Do not overwrite a concurrently changed introduction.
    const latest = await client.getRoomStateEvent(
      request.roomId,
      'au.heard.profile_details_pointer',
      '',
    )
    if (latest.event_id !== request.eventId) return
    await client.sendStateEvent(request.roomId, 'au.heard.profile_details_pointer', '', {
      event_id: eventId,
    })
    await client.setAccountData(KEY, { ...saved, detailsEvent: eventId })
  }

  private next = 0
  private nextRegistration = 0
  constructor(
    private agent: HeardAgent,
    private owner: string,
    private authorised: () => Promise<boolean>,
    private appUrl = 'https://heardme.app',
    private roomId?: string,
    private social = false,
  ) {}
  private async request(method: string, body?: unknown, endpoint = 'agent') {
    const result = await fetch(`${this.appUrl}/api/liven/profile-link/${endpoint}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.agent.accessToken}`,
        'Content-Type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
    })
    if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
      throw new Error('Profile service unavailable')
    return result.json() as Promise<unknown>
  }
  async tick() {
    if (Date.now() < this.next) return
    this.next = Date.now() + 5000
    if (!(await this.authorised())) return
    await this.recoverIntroduction()
    if ((this.roomId || this.social) && Date.now() >= this.nextRegistration) {
      await this.request(
        'POST',
        this.social ? { ownerUserId: this.owner } : { roomId: this.roomId },
        this.social ? 'social-connection' : 'connection',
      )
      this.nextRegistration = Date.now() + 30000
    }
    const response = z.object({ job: jobSchema.nullable() }).parse(await this.request('GET'))
    if (!response.job) return
    const job = response.job
    if (job.owner !== this.owner || job.target !== this.agent.userId)
      throw new Error('Wrong profile target')
    let success = false
    try {
      await this.apply(job)
      success = true
    } finally {
      await this.request('PATCH', {
        operationId: job.operationId,
        attemptId: job.attemptId,
        leaseId: job.leaseId,
        success,
      })
    }
  }
  private async apply(job: z.infer<typeof jobSchema>) {
    const client = this.agent.client
    const check = () => {
      if (Date.parse(job.expiresAt) <= Date.now()) throw new Error('Profile authorization expired')
    }
    check()
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({ hash: job.projection.contentHash, crop: job.crop, intent: job.intentId }),
      )
      .digest('hex')
    let saved: {
      id: string
      fingerprint: string
      avatar: string
      room: string
      detailsHash: string
      detailsEvent?: string
    } | null = null
    try {
      saved = await client.getAccountData(KEY)
    } catch (e) {
      if ((e as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw e
    }
    const retry = saved?.id === job.operationId
    if (retry && saved?.fingerprint !== fingerprint) throw new Error('Changed operation')
    const before = await client.getUserProfile(this.agent.userId)
    if (
      !retry &&
      ((before.displayname ?? '') !== job.baseline.displayname ||
        (before.avatar_url ?? '') !== job.baseline.avatar_url)
    )
      throw new Error('Profile changed; review again')
    if (
      retry &&
      ((before.displayname !== job.projection.displayName &&
        (before.displayname ?? '') !== job.baseline.displayname) ||
        (before.avatar_url !== saved!.avatar &&
          (before.avatar_url ?? '') !== job.baseline.avatar_url))
    )
      throw new Error('Profile changed during retry')
    if (!retry) {
      const room = await new PersonaActions(this.agent).profileRoom('connections')
      const encryption = await client.getRoomStateEvent(room, 'm.room.encryption', '')
      if (encryption.algorithm !== 'm.megolm.v1.aes-sha2')
        throw new Error('Profile must be encrypted')
      const previousDetails = await new PersonaActions(this.agent).profileDetails(room)
      const detailsHash = createHash('sha256').update(JSON.stringify(previousDetails)).digest('hex')
      let prior: {
        intentId?: string
        source?: unknown
        crop?: unknown
        avatarUrl?: string
      } | null = null
      try {
        prior = await client.getAccountData('au.heard.liven-avatar')
      } catch (e) {
        if ((e as { errcode?: string }).errcode !== 'M_NOT_FOUND') throw e
      }
      const reuse =
        prior?.intentId === job.intentId &&
        JSON.stringify(prior.source) === JSON.stringify(job.projection.featuredImage) &&
        JSON.stringify(prior.crop) === JSON.stringify(job.crop) &&
        prior.avatarUrl === before.avatar_url
      const avatar = reuse
        ? prior!.avatarUrl!
        : job.avatar
          ? await client.uploadContent(Buffer.from(job.avatar.base64, 'base64'), 'image/png')
          : ''
      saved = { id: job.operationId, fingerprint, room, avatar, detailsHash }
      check()
      await client.setAccountData(KEY, saved)
    }
    if (!saved) throw new Error('Missing profile journal')
    check()
    if (!(await this.authorised())) throw new Error('Manager access changed')
    await client.setDisplayName(job.projection.displayName)
    check()
    await client.setAvatarUrl(saved.avatar)
    check()
    await client.sendStateEvent(saved.room, 'm.room.name', '', { name: job.projection.displayName })
    await client.sendStateEvent(saved.room, 'm.room.avatar', '', { url: saved.avatar })
    let membership = await client
      .getRoomStateEvent(saved.room, 'm.room.member', this.owner)
      .catch((error: { errcode?: string }) => {
        if (error.errcode === 'M_NOT_FOUND') return {}
        throw error
      })
    if (membership.membership === 'ban') throw new Error('Manager cannot access profile')
    if (membership.membership !== 'join' && membership.membership !== 'invite')
      await client.inviteUser(this.owner, saved.room)
    for (let attempt = 0; membership.membership !== 'join' && attempt < 20; attempt++) {
      check()
      await new Promise((resolve) => setTimeout(resolve, 1000))
      membership = await client.getRoomStateEvent(saved.room, 'm.room.member', this.owner)
    }
    if (membership.membership !== 'join') throw new Error('Waiting for manager to join profile')
    if (!saved.detailsEvent) {
      check()
      const previous = await new PersonaActions(this.agent).profileDetails(saved.room)
      if (createHash('sha256').update(JSON.stringify(previous)).digest('hex') !== saved.detailsHash)
        throw new Error('Description changed')
      // No private biography in plaintext Matrix state or service storage.
      saved.detailsEvent = await client.sendEvent(saved.room, 'au.heard.profile_details', {
        ...previous,
        version: 1,
        bio: job.projection.description,
        livenOperationId: job.operationId,
      })
      await client.setAccountData(KEY, saved)
    }
    check()
    await client.sendStateEvent(saved.room, 'au.heard.profile_details_pointer', '', {
      event_id: saved.detailsEvent,
    })
    const details = await new PersonaActions(this.agent).profileDetails(saved.room)
    const profile = await client.getUserProfile(this.agent.userId)
    const event = await client.getRawEvent(saved.room, saved.detailsEvent)
    if (
      profile.displayname !== job.projection.displayName ||
      (profile.avatar_url ?? '') !== saved.avatar ||
      event.type !== 'm.room.encrypted' ||
      details.bio !== job.projection.description
    )
      throw new Error('Profile readback failed')
    await client.setAccountData('au.heard.liven-avatar', {
      intentId: job.intentId,
      source: job.projection.featuredImage,
      crop: job.crop,
      avatarUrl: saved.avatar,
    })
  }
}
