import { expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-bot-sdk'
import { ensureHermesChannel, publishHermesChannel } from '../src/hermes-channel.js'
const owner = '@owner:test',
  bot = '@bot:test',
  chat = '!chat:test',
  channel = '!channel:test'
const e = (type: string, content: object, state_key = '', sender = bot) => ({
  type,
  content,
  state_key,
  sender,
})
function state() {
  return [
    e('m.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' }),
    e('m.room.join_rules', { join_rule: 'invite' }),
    e('m.room.history_visibility', { history_visibility: 'invited' }),
    e('au.heard.management', { version: 1, owner }),
    e('m.room.member', { membership: 'join' }, owner),
    e('m.room.member', { membership: 'join' }, bot),
  ]
}
function fixture() {
  const source = state(),
    target = state()
  const client = {
    crypto: { isRoomEncrypted: vi.fn(async () => true) },
    getRoomState: vi.fn(async (id: string) => (id === chat ? source : target)),
    getJoinedRooms: vi.fn(async () => [chat]),
    createRoom: vi.fn<(options: unknown) => Promise<string>>().mockResolvedValue(channel),
    sendStateEvent: vi.fn(async () => '$state'),
    sendEvent: vi.fn(async () => '$event'),
  }
  return { source, target, client, matrix: client as unknown as MatrixClient }
}
it('creates an encrypted hidden control room and links the existing conversation', async () => {
  const x = fixture()
  expect(await ensureHermesChannel(x.matrix, chat, owner, bot)).toBe(channel)
  const options = x.client.createRoom.mock.calls[0]?.[0] as unknown as {
    initial_state: { type: string }[]
    invite: string[]
  }
  expect(options.invite).toEqual([owner])
  expect(options.initial_state.some((e) => e.type === 'm.room.encryption')).toBe(true)
  expect(options.initial_state.some((e) => e.type === 'au.heard.group')).toBe(false)
  expect(x.client.sendStateEvent).toHaveBeenCalledWith(chat, 'au.heard.management.channel', '', {
    version: 1,
    roomId: channel,
  })
  expect(x.client.sendEvent).not.toHaveBeenCalled()
})
it('reuses the existing link on restart', async () => {
  const x = fixture()
  x.source.push(e('au.heard.management.channel', { version: 1, roomId: channel }))
  expect(await ensureHermesChannel(x.matrix, chat, owner, bot)).toBe(channel)
  expect(x.client.createRoom).not.toHaveBeenCalled()
})
it('publishes only to the bound channel and refuses extra members or changed bindings', async () => {
  const x = fixture()
  x.source.push(e('au.heard.management.channel', { version: 1, roomId: channel }))
  x.target.push(e('au.heard.management.channel', { version: 1, owner, conversationId: chat }))
  await publishHermesChannel(x.matrix, chat, channel, owner, bot, 'au.heard.management.controls', {
    version: 1,
  })
  expect(x.client.sendEvent).toHaveBeenCalledWith(channel, 'au.heard.management.controls', {
    version: 1,
  })
  x.target.push(e('m.room.member', { membership: 'invite' }, '@stranger:test'))
  await expect(
    publishHermesChannel(x.matrix, chat, channel, owner, bot, 'test', {}),
  ).rejects.toThrow('unavailable')
  expect(x.client.sendEvent).toHaveBeenCalledTimes(1)
})
it('recovers an orphan channel instead of creating duplicates after a link failure', async () => {
  const x = fixture()
  x.client.getJoinedRooms.mockResolvedValue([chat, channel])
  x.target.push(e('au.heard.management.channel', { version: 1, owner, conversationId: chat }))
  expect(await ensureHermesChannel(x.matrix, chat, owner, bot)).toBe(channel)
  expect(x.client.createRoom).not.toHaveBeenCalled()
})
