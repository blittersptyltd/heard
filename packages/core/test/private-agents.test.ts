import { expect, it, vi } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import { privateAgentChats } from '../src/private-agents.js'
import {
  connections,
  acceptPendingProfileInvites,
  stopPrivateAgentFeedSharing,
} from '../src/connections.js'

const me = '@manager:test',
  bot = '@ai.private:test',
  friend = '@friend:test'
const event = (content: object, sender = bot) => ({
  getContent: () => content,
  getSender: () => sender,
})
function fixture() {
  const state: Record<string, ReturnType<typeof event>> = {
    'au.heard.management': event({ version: 1, owner: me }),
    'm.room.join_rules': event({ join_rule: 'invite' }),
  }
  const members = [me, bot].map((userId) => ({
    userId,
    membership: 'join',
    rawDisplayName: userId,
    events: { member: event({}, userId) },
    getMxcAvatarUrl: () => null,
  }))
  const chat = {
    roomId: '!private:test',
    currentState: { getStateEvents: (type: string) => state[type] },
    getMembers: () => members,
    getMember: (id: string) => members.find((m) => m.userId === id),
    getMyMembership: () => 'join',
    hasEncryptionStateEvent: () => true,
  } as unknown as Room
  const ownMembers = [
    ...members,
    {
      userId: friend,
      membership: 'join',
      rawDisplayName: 'Friend',
      getMxcAvatarUrl: () => null,
      events: { member: event({}, friend) },
    },
  ]
  const own = {
    roomId: '!profile:test',
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.group'
          ? event({ kind: 'profile' }, me)
          : type === 'm.room.create'
            ? event({}, me)
            : null,
    },
    getJoinedMembers: () => ownMembers,
    getMember: (id: string) => ownMembers.find((m) => m.userId === id),
    getMyMembership: () => 'join',
  } as unknown as Room
  const rooms = [own, chat]
  const client = {
    getUserId: () => me,
    getRooms: () => rooms,
    getAccountData: () => null,
  } as unknown as MatrixClient
  return { client, state, members, chat, rooms, own }
}
it('lists the private conversation once, excluding its control channel and social relationships', () => {
  const x = fixture()
  x.rooms.push({
    ...x.chat,
    roomId: '!channel:test',
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.management.channel'
          ? event({ version: 1, conversationId: x.chat.roomId })
          : x.state[type],
    },
  } as unknown as Room)
  expect(privateAgentChats(x.client).map((c) => c.room.roomId)).toEqual(['!private:test'])
  expect(connections(x.client).map((c) => c.userId)).toEqual([friend])
})
it('rejects public, unencrypted, foreign-owner and extra-member rooms', () => {
  for (const mutate of [
    (x: ReturnType<typeof fixture>) => {
      x.state['m.room.join_rules'] = event({ join_rule: 'public' })
    },
    (x: ReturnType<typeof fixture>) => {
      x.chat.hasEncryptionStateEvent = () => false
    },
    (x: ReturnType<typeof fixture>) => {
      x.state['au.heard.management'] = event({ version: 1, owner: friend })
    },
    (x: ReturnType<typeof fixture>) => {
      x.members.push({ ...x.members[0]!, userId: friend })
    },
    (x: ReturnType<typeof fixture>) => {
      x.state['au.heard.management'] = event({ version: 1, owner: me }, friend)
    },
  ]) {
    const x = fixture()
    mutate(x)
    expect(privateAgentChats(x.client)).toEqual([])
  }
})
it('does not auto-join private-agent feeds even if legacy connection requests remain', async () => {
  const x = fixture()
  x.rooms.push({
    roomId: '!bot-feed:test',
    getMyMembership: () => 'invite',
    getMember: () => ({ events: { member: event({}, bot) } }),
    currentState: {
      getStateEvents: (type: string) =>
        type === 'm.room.create'
          ? event({}, bot)
          : type === 'au.heard.group'
            ? event({ kind: 'profile' })
            : null,
    },
  } as unknown as Room)
  const joinRoom = vi.fn()
  Object.assign(x.client, {
    getAccountDataFromServer: async (type: string) => ({
      users: type === 'au.heard.connection_requests' ? [bot] : [],
    }),
    joinRoom,
    setAccountData: vi.fn(),
    isUserIgnored: () => false,
  })
  expect(await acceptPendingProfileInvites(x.client)).toEqual([])
  expect(joinRoom).not.toHaveBeenCalled()
})
it('removes legacy feed access only on request and preserves the private conversation', async () => {
  const x = fixture()
  const kick = vi.fn(),
    leave = vi.fn(),
    forget = vi.fn()
  Object.assign(x.client, {
    getAccountDataFromServer: async () => ({ users: [] }),
    setAccountData: vi.fn(),
    kick,
    leave,
    forget,
  })
  await stopPrivateAgentFeedSharing(x.client, bot)
  expect(kick).toHaveBeenCalledWith(x.own.roomId, bot, 'disconnected')
  expect(leave).not.toHaveBeenCalled()
  expect(forget).not.toHaveBeenCalled()
  await expect(stopPrivateAgentFeedSharing(x.client, friend)).rejects.toThrow(
    'not your private agent',
  )
})
it('reconciles an approved social invitation but does not accept an unsolicited one', async () => {
  const x = fixture()
  const social = {
    roomId: '!friend-feed:test',
    getMyMembership: () => 'invite',
    getMember: () => ({ events: { member: event({}, friend) } }),
    currentState: {
      getStateEvents: (type: string) =>
        type === 'm.room.create'
          ? event({}, friend)
          : type === 'au.heard.group'
            ? event({ kind: 'profile' })
            : null,
    },
  } as unknown as Room
  x.rooms.push(social)
  let approved = false
  const joinRoom = vi.fn(),
    invite = vi.fn()
  Object.assign(x.client, {
    getAccountDataFromServer: async (type: string) => ({
      users: approved && type === 'au.heard.connection_requests' ? [friend] : [],
    }),
    setAccountData: vi.fn(),
    joinRoom,
    invite,
    getCrypto: () => undefined,
    isUserIgnored: () => false,
  })
  await acceptPendingProfileInvites(x.client)
  expect(joinRoom).not.toHaveBeenCalled()
  approved = true
  expect(await acceptPendingProfileInvites(x.client)).toEqual(['!friend-feed:test'])
  expect(joinRoom).toHaveBeenCalledWith('!friend-feed:test')
  expect(invite).not.toHaveBeenCalled()
})
