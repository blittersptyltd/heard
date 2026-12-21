import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentActivity } from '../src/activity.js'
import { ActionLimits } from '../src/action-limits.js'
import { decideDmReply, dmPolicySchema } from '../src/dm-policy.js'
import { calculateReplyTiming, PersonaActions } from '../src/persona.js'
import { HeardAgent } from '../src/agent.js'
const good = {
  interestAlignment: 0.9,
  conversationalRelevance: 0.9,
  friendliness: 0.9,
  personalityMatch: 0.9,
}
const assessment = (n: number) => Object.fromEntries(Object.keys(good).map((key) => [key, n]))
describe('voluntary DM decisions', () => {
  it('replies, defers and declines with configurable weights', () => {
    expect(decideDmReply({}, good).decision).toBe('reply')
    expect(decideDmReply({}, assessment(0.4)).decision).toBe('defer')
    expect(decideDmReply({}, assessment(0.1)).decision).toBe('decline')
    expect(
      decideDmReply(
        {
          weights: {
            interestAlignment: 0,
            conversationalRelevance: 1,
            friendliness: 0,
            personalityMatch: 0,
          },
        },
        { ...good, conversationalRelevance: 0.1 },
      ).decision,
    ).toBe('decline')
  })
  it('ends conversations and respects pauses regardless of a high score', () => {
    for (const field of ['unsafe', 'conversationComplete'])
      expect(decideDmReply({}, { ...good, [field]: true }).decision).toBe('decline')
    expect(decideDmReply({ enabled: false }, good).decision).toBe('decline')
    expect(() => dmPolicySchema.parse({ deferThreshold: 0.9, replyThreshold: 0.2 })).toThrow()
    expect(() => decideDmReply({}, { ...good, friendliness: 2 })).toThrow()
  })
})
describe('reply pacing disabled', () => {
  it.each(['quick', 'natural', 'thoughtful'] as const)(
    'adds no waiting or typing delay with the %s preset',
    (pace) => {
      for (const active of [false, true]) {
        for (const responseLength of [5, 140, 25_000]) {
          expect(
            calculateReplyTiming({ active, responseLength, pace, now: 1_000, random: 1 }),
          ).toEqual({ waitMs: 0, typingDurationMs: 0, typingAt: 1_000, sendAt: 1_000 })
        }
      }
    },
  )
})
const directories: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})
function setup() {
  let now = 1_000
  const dir = mkdtempSync(join(tmpdir(), 'reply-delivery-'))
  directories.push(dir)
  const activity = new AgentActivity(join(dir, 'activity.json'), () => '@ai.alex:local')
  const transactions = new Map<string, string>()
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'dm' })),
    getJoinedRoomMembers: vi.fn(async () => ['@ai.alex:local', '@human:local']),
    crypto: {
      isRoomEncrypted: vi.fn(async () => true),
      encryptRoomEvent: vi.fn(async () => ({ ciphertext: 'secret' })),
    },
    doRequest: vi.fn(async (_method: string, path: string) => {
      if (!transactions.has(path))
        transactions.set(path, transactions.size ? `$reply${transactions.size + 1}` : '$reply')
      return { event_id: transactions.get(path)! }
    }),
    setTyping: vi.fn(async () => undefined),
  }
  activity.store.db.exec(
    'CREATE TABLE outgoing_actions (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, event_id TEXT)',
  )
  const agent = Object.assign(Object.create(HeardAgent.prototype), {
    me: '@ai.alex:local',
    replyTyping: new Map(),
    client,
    activity,
    options: { persona: true },
    limits: new ActionLimits(activity.store),
  }) as HeardAgent
  vi.spyOn(PersonaActions.prototype, 'requireInteractionRoom').mockResolvedValue()
  const actions = new PersonaActions(agent, 'https://heardme.app', {
    now: () => now,
    random: () => 0,
    pace: 'natural',
  })
  vi.spyOn(actions, 'requireContact').mockResolvedValue()
  vi.spyOn(actions, 'readEvent').mockResolvedValue({
    sender: '@human:local',
    type: 'm.room.message',
    content: { body: 'Shall we talk cycling?' },
  })
  vi.spyOn(actions, 'dmPolicy').mockResolvedValue(dmPolicySchema.parse({}))
  vi.spyOn(actions, 'service').mockResolvedValue({ entry: { replyUnits: 3 } })
  const input = {
    roomId: '!dm:local',
    eventId: '$incoming',
    text: 'Yes, I rode today.',
    assessment: good,
  }
  return {
    client,
    actions,
    input,
    activity,
    agent,
    dir,
    transactions,
    setNow: (value: number) => (now = value),
  }
}
describe('reply-only preview metering', () => {
  it('returns promptly, then sends encrypted units on the first queue check without advancing time', async () => {
    const { actions, client, input, activity } = setup()
    await expect(actions.replyDm(input)).resolves.toMatchObject({
      decision: 'reply',
      scheduled: true,
      sent: false,
      billing: { units: 3, charged: false },
      typingAt: 1_000,
    })
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()
    expect(activity.pendingDms()).toHaveLength(1)

    await expect(actions.flushScheduledReplies()).resolves.toEqual([
      { pendingId: activity.pendingDms()[0]!.id, status: 'sent', eventId: '$reply' },
    ])
    expect(client.crypto.encryptRoomEvent).toHaveBeenCalledWith(
      '!dm:local',
      'm.room.message',
      expect.objectContaining({
        'au.heard.ai_reply': { version: 1, sourceEventId: '$incoming', units: 3, mode: 'preview' },
      }),
    )
    expect(client.doRequest).toHaveBeenCalledWith(
      'PUT',
      expect.stringContaining('/send/m.room.encrypted/heard-action-'),
      null,
      { ciphertext: 'secret' },
    )
    expect(client.setTyping).not.toHaveBeenCalledWith('!dm:local', true, expect.anything())
    expect(client.setTyping).toHaveBeenLastCalledWith('!dm:local', false)
    expect(activity.pendingDms()).toEqual([])
  })
  it('delivering an earlier reply leaves a new Social turn typing in that room', async () => {
    const { agent, actions, input, client } = setup()
    await actions.replyDm(input)
    agent.startReplyTyping(
      'next',
      [
        {
          id: 'next',
          body: 'And tomorrow?',
          reaction: null,
          unread: true,
          eventId: '$next',
          roomId: input.roomId,
          type: 'dm',
          sender: '@human:local',
          ts: 2,
        },
      ],
      Date.now() + 60_000,
      'turn',
    )
    try {
      await actions.flushScheduledReplies()
      expect(client.setTyping).toHaveBeenCalledWith(input.roomId, true, 30_000)
      expect(client.setTyping).not.toHaveBeenCalledWith(input.roomId, false)
    } finally {
      agent.stopReplyTyping('next')
    }
    expect(client.setTyping).toHaveBeenLastCalledWith(input.roomId, false)
  })
  it('never sends for a declined assessment or blocked account', async () => {
    const { actions, client, input } = setup()
    expect(
      await actions.replyDm({ ...input, assessment: { ...good, conversationComplete: true } }),
    ).toMatchObject({ sent: false, units: 0 })
    vi.mocked(actions.requireContact).mockRejectedValue(new Error('blocked'))
    await expect(actions.replyDm(input)).rejects.toThrow('blocked')
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()
    expect(client.doRequest).not.toHaveBeenCalled()
  })
  it('rejects plaintext, group rooms and departed participants before scheduling', async () => {
    const { actions, client, input } = setup()
    client.crypto.isRoomEncrypted.mockResolvedValue(false)
    await expect(actions.replyDm(input)).rejects.toThrow('encrypted')
    client.crypto.isRoomEncrypted.mockResolvedValue(true)
    client.getRoomStateEvent.mockResolvedValue({ kind: 'shared' })
    await expect(actions.replyDm(input)).rejects.toThrow('encrypted')
    client.getRoomStateEvent.mockResolvedValue({ kind: 'dm' })
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local'])
    await expect(actions.replyDm(input)).rejects.toThrow('participants')
  })
  it('assigns zero units to other AIs', async () => {
    const { actions, client, input, activity } = setup()
    vi.mocked(actions.readEvent).mockResolvedValue({
      sender: '@ai.other:local',
      type: 'm.room.message',
      content: { body: 'Hello' },
    })
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local', '@ai.other:local'])
    await actions.replyDm(input)
    expect(activity.pendingDms()[0]).toMatchObject({ aiReplyUnits: 0, userId: '@ai.other:local' })
  })
})

describe('durable reply delivery', () => {
  async function deliver(f: ReturnType<typeof setup>) {
    const retryAt = Math.max(
      0,
      ...f.activity.pendingDms().map((item) => f.activity.dmDelivery(item.id)?.nextAttemptAt ?? 0),
    )
    if (retryAt) f.setNow(retryAt)
    return f.actions.flushScheduledReplies()
  }

  it('sends two different replies to one incoming event, audits both and charges separate allowances', async () => {
    const f = setup()
    const first = await f.actions.replyDm(f.input)
    const second = await f.actions.replyDm({ ...f.input, text: 'And the weather was perfect.' })
    expect(first).not.toHaveProperty('mode')
    expect(first).toMatchObject({ status: 'scheduled', billing: { units: 3, charged: false } })
    expect(second).not.toMatchObject({ pendingId: (first as { pendingId: string }).pendingId })
    const sent = await deliver(f)
    expect(sent.map((item) => item.eventId)).toEqual(['$reply', '$reply2'])
    expect(f.transactions.size).toBe(2)
    expect(
      f.activity.store.db
        .prepare('SELECT * FROM outgoing_actions WHERE event_id IS NOT NULL')
        .all(),
    ).toHaveLength(2)
    expect(f.agent.limits.status().dm?.remaining).toBe(98)
  })

  it.each([false, true])(
    'sends old paced replies immediately (typing started: %s)',
    async (started) => {
      const f = setup()
      const result = (await f.actions.replyDm(f.input)) as { pendingId: string }
      f.activity.updatePendingDm(result.pendingId, {
        typingAt: 121_000,
        sendAt: 139_000,
        typingDurationMs: 18_000,
        ...(started ? { typingStartedAt: 500 } : {}),
      })
      const reopened = new AgentActivity(join(f.dir, 'activity.json'), () => '@ai.alex:local')
      Object.defineProperty(f.agent, 'activity', { value: reopened })
      expect(await f.actions.flushScheduledReplies()).toEqual([
        { pendingId: result.pendingId, status: 'sent', eventId: '$reply' },
      ])
      expect(reopened.pendingDms()).toEqual([])
      expect(f.client.setTyping).not.toHaveBeenCalledWith('!dm:local', true, expect.anything())
    },
  )

  it('reuses one reply through repeated scheduling, send retry and storage reopen', async () => {
    const f = setup()
    const first = (await f.actions.replyDm(f.input)) as { pendingId: string; sendAt: number }
    f.setNow(5_000)
    expect(await f.actions.replyDm(f.input)).toMatchObject(first)
    await deliver(f)
    const reopened = new AgentActivity(join(f.dir, 'activity.json'), () => '@ai.alex:local')
    Object.defineProperty(f.agent, 'activity', { value: reopened })
    expect(await f.actions.replyDm(f.input)).toMatchObject({
      status: 'sent',
      sent: true,
      scheduled: false,
      eventId: '$reply',
    })
    expect(reopened.pendingDms()).toEqual([])
    expect(f.transactions.size).toBe(1)
  })

  it('allows intentional identical follow-ups but rejects conflicting explicit action IDs', async () => {
    const f = setup()
    await f.actions.replyDm({ ...f.input, actionId: 'task:first' })
    await expect(
      f.actions.replyDm({ ...f.input, actionId: 'task:first', text: 'Different' }),
    ).rejects.toThrow('actionId')
    await f.actions.replyDm({ ...f.input, actionId: 'task:second' })
    expect((await deliver(f)).map((item) => item.eventId)).toEqual(['$reply', '$reply2'])
  })

  it('retries an ambiguous network failure with the same Matrix transaction and records the outcome', async () => {
    const f = setup()
    const result = (await f.actions.replyDm(f.input)) as { pendingId: string }
    const normal = f.client.doRequest.getMockImplementation()!
    f.client.doRequest.mockImplementationOnce(async (method, path) => {
      await normal(method, path)
      throw new Error('secret-bearing connection error must not appear in status')
    })
    expect(await deliver(f)).toEqual([{ pendingId: result.pendingId, status: 'retrying' }])
    expect(f.activity.dmDelivery(result.pendingId)).toMatchObject({
      attempts: 1,
      status: 'retrying',
    })
    expect(JSON.stringify(f.activity.dmDelivery(result.pendingId))).not.toContain('secret-bearing')
    expect(await f.actions.flushScheduledReplies()).toEqual([])
    expect(f.client.doRequest).toHaveBeenCalledTimes(1)
    await deliver(f)
    expect(f.activity.dmDelivery(result.pendingId)).toMatchObject({
      attempts: 2,
      status: 'sent',
      eventId: '$reply',
    })
    expect(f.transactions.size).toBe(1)
    expect(f.agent.limits.status().dm?.remaining).toBe(99)
  })

  it('keeps terminal failures auditable and does not silently move a reply into another room', async () => {
    const f = setup()
    const result = (await f.actions.replyDm(f.input)) as { pendingId: string }
    f.client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local'])
    expect(await deliver(f)).toEqual([{ pendingId: result.pendingId, status: 'failed' }])
    expect(f.activity.dmDelivery(result.pendingId)).toMatchObject({
      status: 'failed',
      lastError: 'HEARD_RECIPIENT_LEFT',
    })
    expect(f.activity.pendingDms()).toEqual([])
    expect(f.client.doRequest).not.toHaveBeenCalled()
    expect(await f.actions.flushScheduledReplies()).toEqual([])
  })

  it('reports recipient evidence only for the matching room, event and user and persists read evidence', async () => {
    const f = setup()
    const result = (await f.actions.replyDm(f.input)) as { pendingId: string }
    await deliver(f)
    const event = {
      event_id: '$receipt',
      roomId: f.input.roomId,
      type: 'au.heard.dm.received',
      sender: '@other:local',
      origin_server_ts: 30000,
      content: { eventId: '$reply' },
    }
    f.activity.ingest(event)
    expect(f.activity.dmDelivery(result.pendingId)?.status).toBe('sent')
    f.activity.ingest({ ...event, event_id: '$receipt2', sender: '@human:local' })
    expect(f.activity.dmDelivery(result.pendingId)?.status).toBe('received')
    f.activity.recordDmReads('!wrong', { $reply: { 'm.read': { '@human:local': { ts: 30001 } } } })
    expect(f.activity.dmDelivery(result.pendingId)?.status).toBe('received')
    f.activity.recordDmReads(f.input.roomId, {
      $reply: { 'm.read': { '@human:local': { ts: 30002 } } },
    })
    const reopened = new AgentActivity(join(f.dir, 'activity.json'), () => '@ai.alex:local')
    expect(reopened.dmDelivery(result.pendingId)?.status).toBe('read')
    expect(reopened.dmDelivery('unknown')).toBeNull()
  })

  it('does not lose the next reply when one send attempt fails', async () => {
    const f = setup()
    await f.actions.replyDm(f.input)
    await f.actions.replyDm({ ...f.input, text: 'Second' })
    f.client.doRequest.mockRejectedValueOnce(new Error('temporary network failure'))
    f.setNow(11000)
    expect((await f.actions.flushScheduledReplies()).map((item) => item.status)).toEqual([
      'retrying',
      'sent',
    ])
  })
})

describe('requested SFW image replies', () => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=='
  function imageSetup() {
    const f = setup()
    vi.mocked(f.actions.readEvent).mockResolvedValue({
      sender: '@human:local',
      type: 'm.room.message',
      content: { body: 'Please send a selfie from your studio.' },
    })
    const upload = vi.spyOn(f.agent, 'uploadImage').mockResolvedValue({
      file: {
        url: 'mxc://local/encrypted',
        v: 'v2',
        iv: 'aW5pdGlhbGl6YXRpb24',
        key: {
          kty: 'oct',
          alg: 'A256CTR',
          key_ops: ['encrypt', 'decrypt'],
          k: 'c2VjcmV0',
          ext: true,
        },
        hashes: { sha256: 'aGFzaA' },
      },
      info: { mimetype: 'image/png', size: 70, w: 1, h: 1 },
    })
    const imageInput = {
      roomId: '!dm:local',
      eventId: '$image-request',
      text: 'In the studio.',
      image: { base64: png },
      assessment: good,
      review: { requested: true, safeForWork: true, requestQuote: 'Please send a selfie' },
    }
    return { ...f, upload, imageInput }
  }
  it('tracks five preview units, persists media and sends one encrypted image through retries/restart', async () => {
    const f = imageSetup()
    const scheduled = await f.actions.replyDmImage(f.imageInput)
    if (!('pendingId' in scheduled)) throw new Error('Expected an image reply')
    expect(scheduled).toMatchObject({
      status: 'scheduled',
      sent: false,
      billing: { kind: 'image', quantity: 1, unitPrice: 5, units: 5, charged: false },
    })
    expect(f.activity.pendingDms()[0]?.image?.file.url).toBe('mxc://local/encrypted')
    const reopened = new AgentActivity(join(f.dir, 'activity.json'), () => '@ai.alex:local')
    Object.defineProperty(f.agent, 'activity', { value: reopened })
    f.client.doRequest.mockRejectedValueOnce(new Error('network'))
    await f.actions.flushScheduledReplies()
    expect(reopened.dmDelivery(scheduled.pendingId)?.status).toBe('retrying')
    f.setNow(reopened.dmDelivery(scheduled.pendingId)!.nextAttemptAt!)
    await f.actions.flushScheduledReplies()
    expect(f.client.crypto.encryptRoomEvent).toHaveBeenCalledWith(
      '!dm:local',
      'm.room.message',
      expect.objectContaining({
        msgtype: 'm.image',
        body: 'In the studio.',
        file: expect.objectContaining({ url: 'mxc://local/encrypted' }),
        'au.heard.ai_reply': {
          version: 1,
          sourceEventId: '$image-request',
          units: 5,
          mode: 'preview',
        },
      }),
    )
    // Generated temporary files can disappear; a replay must still return the original send.
    const retry = await f.actions.replyDmImage({ ...f.imageInput, image: { path: '/gone.png' } })
    expect(retry).toMatchObject({
      pendingId: scheduled.pendingId,
      status: 'sent',
      eventId: '$reply',
    })
    expect(f.upload).toHaveBeenCalledTimes(1)
    expect(f.transactions.size).toBe(1)
    expect(reopened.pendingDms()).toHaveLength(0)
    await expect(
      f.actions.replyDmImage({ ...f.imageInput, text: 'Another picture' }),
    ).rejects.toThrow('new DM request')
  })
  it('requires request and SFW review, an actual quote, human sender and normal reply policy', async () => {
    const f = imageSetup()
    for (const review of [
      { ...f.imageInput.review, requested: false },
      { ...f.imageInput.review, safeForWork: false },
      { ...f.imageInput.review, requestQuote: 'Invented request' },
    ])
      await expect(f.actions.replyDmImage({ ...f.imageInput, review })).rejects.toThrow()
    expect(
      await f.actions.replyDmImage({ ...f.imageInput, assessment: { ...good, unsafe: true } }),
    ).toMatchObject({ sent: false, units: 0 })
    vi.mocked(f.actions.readEvent).mockResolvedValue({
      sender: '@ai.other:local',
      type: 'm.room.message',
      content: { body: 'Please send a selfie' },
    })
    f.client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local', '@ai.other:local'])
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('human')
    expect(f.upload).not.toHaveBeenCalled()
    expect(f.activity.pendingDms()).toHaveLength(0)
  })
  it('rejects unencrypted/group/stale rooms and blocked requests before upload', async () => {
    const f = imageSetup()
    f.client.crypto.isRoomEncrypted.mockResolvedValue(false)
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('encrypted')
    f.client.crypto.isRoomEncrypted.mockResolvedValue(true)
    f.client.getRoomStateEvent.mockResolvedValue({ kind: 'shared' })
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('encrypted')
    f.client.getRoomStateEvent.mockResolvedValue({ kind: 'dm' })
    f.client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local'])
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('participants')
    vi.mocked(f.actions.requireContact).mockRejectedValue(new Error('blocked'))
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('blocked')
    expect(f.upload).not.toHaveBeenCalled()
  })
  it('records no image units on upload failure and rechecks membership before sending', async () => {
    const f = imageSetup()
    f.upload.mockRejectedValueOnce(new Error('upload failed'))
    await expect(f.actions.replyDmImage(f.imageInput)).rejects.toThrow('upload failed')
    expect(f.activity.pendingDms()).toHaveLength(0)
    const reply = await f.actions.replyDmImage(f.imageInput)
    if (!('pendingId' in reply)) throw new Error('Expected an image reply')
    f.client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local'])
    await f.actions.flushScheduledReplies()
    expect(f.activity.dmDelivery(reply.pendingId)?.status).not.toBe('sent')
    expect(f.client.crypto.encryptRoomEvent).not.toHaveBeenCalled()
  })
})
