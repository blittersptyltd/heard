import { managementControlsSchema } from '../src/management-controls.js'
import { describe, it, expect, vi } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import {
  managementChannel,
  joinManagementChannels,
  MANAGEMENT_CHANNEL,
} from '../src/management-channel.js'
const owner = '@owner:test',
  bot = '@bot:test'
function fixture() {
  const event = (content: object, sender = bot) => ({
    getContent: () => content,
    getSender: () => sender,
  })
  const sourceState: Record<string, ReturnType<typeof event>> = {
    'au.heard.management': event({ version: 1, owner }),
    [MANAGEMENT_CHANNEL]: event({ version: 1, roomId: '!channel:test' }),
  }
  const targetState: Record<string, ReturnType<typeof event>> = {
    [MANAGEMENT_CHANNEL]: event({ version: 1, owner, conversationId: '!chat:test' }),
    'm.room.join_rules': event({ join_rule: 'invite' }),
    'm.room.history_visibility': event({ history_visibility: 'invited' }),
    'm.room.member': event({ membership: 'invite' }),
  }
  const members = [
    { userId: owner, membership: 'join' },
    { userId: bot, membership: 'join' },
  ]
  const make = (roomId: string, state: typeof sourceState) =>
    ({
      roomId,
      currentState: { getStateEvents: (type: string) => state[type] },
      hasEncryptionStateEvent: () => true,
      getMembers: () => members,
      getMyMembership: () => 'join',
    }) as unknown as Room
  const source = make('!chat:test', sourceState),
    channel = make('!channel:test', targetState)
  const client = {
    getRoom: (id: string) => (id === channel.roomId ? channel : source),
    getRooms: () => [source, channel],
    joinRoom: vi.fn(async () => {}),
  } as unknown as MatrixClient
  return { client, source, channel, sourceState, targetState, members, event }
}
describe('private control channel', () => {
  it('accepts only the bound agent and matching reverse link', () => {
    const x = fixture()
    expect(managementChannel(x.client, x.source, owner)).toBe(x.channel)
    x.targetState[MANAGEMENT_CHANNEL] = x.event({
      version: 1,
      owner,
      conversationId: '!other:test',
    })
    expect(managementChannel(x.client, x.source, owner)).toBeNull()
  })
  it('rejects foreign link senders, extra members and unencrypted channels', () => {
    const x = fixture()
    x.sourceState[MANAGEMENT_CHANNEL] = x.event(
      { version: 1, roomId: x.channel.roomId },
      '@stranger:test',
    )
    expect(managementChannel(x.client, x.source, owner)).toBeNull()
    const y = fixture()
    y.members.push({ userId: '@extra:test', membership: 'invite' })
    expect(managementChannel(y.client, y.source, owner)).toBeNull()
    const z = fixture()
    z.channel.hasEncryptionStateEvent = () => false
    expect(managementChannel(z.client, z.source, owner)).toBeNull()
  })
  it('joins a stripped invitation only when the bound agent links and invites it', async () => {
    const x = fixture()
    x.channel.getMyMembership = () => 'invite'
    delete x.targetState[MANAGEMENT_CHANNEL]
    await joinManagementChannels(x.client, owner)
    expect(x.client.joinRoom).toHaveBeenCalledWith(x.channel.roomId)
    x.targetState['m.room.member'] = x.event({ membership: 'invite' }, '@stranger:test')
    vi.mocked(x.client.joinRoom).mockClear()
    await joinManagementChannels(x.client, owner)
    expect(x.client.joinRoom).not.toHaveBeenCalled()
  })
})

it('accepts context usage without requiring it from older connectors', () => {
  const schema = managementControlsSchema.shape.session
  const session = { id: 'bot', canStartFresh: true }
  expect(schema.parse(session)?.context).toBeUndefined()
  expect(schema.parse({ ...session, context: { used: 0, limit: 256000 } })?.context).toEqual({
    used: 0,
    limit: 256000,
  })
  for (const context of [
    { used: -1, limit: 100 },
    { used: 1, limit: 0 },
    { used: 1.5, limit: 100 },
    { used: Infinity, limit: 100 },
  ])
    expect(schema.safeParse({ ...session, context }).success).toBe(false)
})
