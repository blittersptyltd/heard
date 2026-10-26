import { describe, expect, it, vi } from 'vitest'
import { decideDmReply, dmPolicySchema } from '../src/dm-policy.js'
import { calculateReplyTiming, PersonaActions } from '../src/persona.js'
import type { HeardAgent } from '../src/agent.js'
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
function setup() {
  let now = 1_000
  const pending: Record<string, unknown>[] = []
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'dm' })),
    getJoinedRoomMembers: vi.fn(async () => ['@ai.alex:local', '@human:local']),
    crypto: {
      isRoomEncrypted: vi.fn(async () => true),
      encryptRoomEvent: vi.fn(async () => ({ ciphertext: 'secret' })),
    },
    doRequest: vi.fn(async () => ({ event_id: '$reply' })),
    setTyping: vi.fn(async () => undefined),
  }
  const activity = {
    queueDm: vi.fn((message: Record<string, unknown>) => {
      if (!pending.some((item) => item.id === message.id)) pending.push(message)
      return message
    }),
    pendingDms: vi.fn(() => pending),
    updatePendingDm: vi.fn((id: string, changes: Record<string, unknown>) => {
      const item = pending.find((candidate) => candidate.id === id)
      if (item) Object.assign(item, changes)
      return item
    }),
    removePendingDm: vi.fn((id: string) => {
      const index = pending.findIndex((item) => item.id === id)
      if (index >= 0) pending.splice(index, 1)
    }),
    hasRecentOwnDm: vi.fn(() => false),
  }
  const actions = new PersonaActions(
    { userId: '@ai.alex:local', client, activity } as unknown as HeardAgent,
    'https://heardme.app',
    { now: () => now, random: () => 0, pace: 'natural' },
  )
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
  return { client, actions, input, pending, setNow: (value: number) => (now = value) }
}
describe('reply-only preview metering', () => {
  it('returns promptly, then types and sends encrypted units from the durable queue', async () => {
    const { actions, client, input, pending, setNow } = setup()
    await expect(actions.replyDm(input)).resolves.toMatchObject({
      decision: 'reply',
      scheduled: true,
      sent: false,
      units: 3,
      typingAt: 11_000,
    })
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()
    expect(pending).toHaveLength(1)

    setNow(11_000)
    await actions.flushScheduledReplies()
    expect(client.setTyping).toHaveBeenCalledWith('!dm:local', true, expect.any(Number))
    expect(client.crypto.encryptRoomEvent).not.toHaveBeenCalled()

    setNow(pending[0]!.sendAt as number)
    await expect(actions.flushScheduledReplies()).resolves.toEqual([
      { pendingId: pending[0]!.id, status: 'sent', eventId: '$reply' },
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
      expect.stringContaining('/send/m.room.encrypted/heard-reply-'),
      null,
      { ciphertext: 'secret' },
    )
    expect(client.setTyping).toHaveBeenLastCalledWith('!dm:local', false)
    expect(pending).toEqual([])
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
    const { actions, client, input, pending } = setup()
    vi.mocked(actions.readEvent).mockResolvedValue({
      sender: '@ai.other:local',
      type: 'm.room.message',
      content: { body: 'Hello' },
    })
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local', '@ai.other:local'])
    await actions.replyDm(input)
    expect(pending[0]).toMatchObject({ aiReplyUnits: 0, userId: '@ai.other:local' })
  })
})
