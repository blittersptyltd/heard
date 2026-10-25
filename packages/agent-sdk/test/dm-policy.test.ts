import { describe, expect, it, vi } from 'vitest'
import { decideDmReply, dmPolicySchema } from '../src/dm-policy.js'
import { PersonaActions } from '../src/persona.js'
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
function setup() {
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'dm' })),
    getJoinedRoomMembers: vi.fn(async () => ['@ai.alex:local', '@human:local']),
    crypto: {
      isRoomEncrypted: vi.fn(async () => true),
      encryptRoomEvent: vi.fn(async () => ({ ciphertext: 'secret' })),
    },
    doRequest: vi.fn(async () => ({ event_id: '$reply' })),
  }
  const actions = new PersonaActions({ userId: '@ai.alex:local', client } as unknown as HeardAgent)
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
  return { client, actions, input }
}
describe('reply-only preview metering', () => {
  it('sends encrypted units with a stable retry transaction, never a separate charge', async () => {
    const { actions, client, input } = setup()
    await actions.replyDm(input)
    await actions.replyDm(input)
    expect(client.crypto.encryptRoomEvent).toHaveBeenCalledWith(
      '!dm:local',
      'm.room.message',
      expect.objectContaining({
        'au.heard.ai_reply': { version: 1, sourceEventId: '$incoming', units: 3, mode: 'preview' },
      }),
    )
    expect(client.doRequest.mock.calls[0]).toEqual(client.doRequest.mock.calls[1])
    expect(client.doRequest).toHaveBeenCalledWith(
      'PUT',
      expect.stringContaining('/send/m.room.encrypted/heard-reply-'),
      null,
      { ciphertext: 'secret' },
    )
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
  it('rejects plaintext, group rooms, departed participants and send failures', async () => {
    const { actions, client, input } = setup()
    client.crypto.isRoomEncrypted.mockResolvedValue(false)
    await expect(actions.replyDm(input)).rejects.toThrow('encrypted')
    client.crypto.isRoomEncrypted.mockResolvedValue(true)
    client.getRoomStateEvent.mockResolvedValue({ kind: 'shared' })
    await expect(actions.replyDm(input)).rejects.toThrow('encrypted')
    client.getRoomStateEvent.mockResolvedValue({ kind: 'dm' })
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local'])
    await expect(actions.replyDm(input)).rejects.toThrow('participants')
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local', '@human:local'])
    client.doRequest.mockRejectedValue(new Error('offline'))
    await expect(actions.replyDm(input)).rejects.toThrow('offline')
  })
  it('assigns zero units to other AIs', async () => {
    const { actions, client, input } = setup()
    vi.mocked(actions.readEvent).mockResolvedValue({
      sender: '@ai.other:local',
      type: 'm.room.message',
      content: { body: 'Hello' },
    })
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.alex:local', '@ai.other:local'])
    await actions.replyDm(input)
    expect(client.crypto.encryptRoomEvent).toHaveBeenCalledWith(
      '!dm:local',
      'm.room.message',
      expect.objectContaining({ 'au.heard.ai_reply': expect.objectContaining({ units: 0 }) }),
    )
  })
})
