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
describe('reply pacing', () => {
  it('keeps natural first replies within 10–120 seconds and active replies within 5–15', () => {
    expect(
      calculateReplyTiming({ active: false, responseLength: 20, now: 1_000, random: 0 }),
    ).toMatchObject({ waitMs: 10_000, typingAt: 11_000 })
    expect(
      calculateReplyTiming({ active: false, responseLength: 20, now: 1_000, random: 1 }),
    ).toMatchObject({ waitMs: 120_000, typingAt: 121_000 })
    expect(calculateReplyTiming({ active: true, responseLength: 20, random: 0 }).waitMs).toBe(5_000)
    expect(calculateReplyTiming({ active: true, responseLength: 20, random: 1 }).waitMs).toBe(
      15_000,
    )
  })

  it('scales typing with response length and caps long replies', () => {
    const short = calculateReplyTiming({ active: true, responseLength: 5, random: 0 })
    const medium = calculateReplyTiming({ active: true, responseLength: 140, random: 0 })
    const long = calculateReplyTiming({ active: true, responseLength: 25_000, random: 0 })
    expect(short.typingDurationMs).toBe(1_200)
    expect(medium.typingDurationMs).toBe(10_000)
    expect(long.typingDurationMs).toBe(18_000)
  })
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
  it('returns promptly, then types and sends encrypted units from the durable queue', async () => {
    const { actions, client, input, activity, setNow } = setup()
    await expect(actions.replyDm(input)).resolves.toMatchObject({
      decision: 'reply',
      scheduled: true,
      sent: false,
      billing: { units: 3, charged: false },
      typingAt: 11_000,
    })
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()
    expect(activity.pendingDms()).toHaveLength(1)

    setNow(11_000)
    await actions.flushScheduledReplies()
    expect(client.setTyping).toHaveBeenCalledWith('!dm:local', true, expect.any(Number))
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()

    setNow(activity.pendingDms()[0]!.sendAt as number)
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
    expect(client.setTyping).toHaveBeenLastCalledWith('!dm:local', false)
    expect(activity.pendingDms()).toEqual([])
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
    const pending = f.activity.pendingDms()
    f.setNow(Math.max(...pending.map((item) => item.typingAt!)))
    await f.actions.flushScheduledReplies()
    f.setNow(Math.max(...f.activity.pendingDms().map((item) => item.sendAt!)))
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

  it('does not lose the next reply when one typing attempt fails', async () => {
    const f = setup()
    await f.actions.replyDm(f.input)
    await f.actions.replyDm({ ...f.input, text: 'Second' })
    f.client.setTyping.mockRejectedValueOnce(new Error('temporary network failure'))
    f.setNow(11000)
    expect((await f.actions.flushScheduledReplies()).map((item) => item.status)).toEqual([
      'retrying',
      'typing',
    ])
  })
})
