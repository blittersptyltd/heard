import { describe, expect, it, vi } from 'vitest'
import { PersonaActions } from '../src/persona.js'
import type { HeardAgent } from '../src/agent.js'

function setup() {
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'shared', allowAgents: true })),
    getAccountData: vi.fn(async () => ({})),
    doRequest: vi.fn(),
    joinRoom: vi.fn(),
    sendEvent: vi.fn(),
    inviteUser: vi.fn(),
  }
  const actions = new PersonaActions({ client, userId: '@ai.salem:local' } as unknown as HeardAgent)
  return { client, actions }
}
describe('persona permissions', () => {
  it('requires current rules before posting and fails closed on service failure', async () => {
    const { actions } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      rules: 'Be kind',
      version: 'v1',
      accepted: false,
    })
    await expect(actions.requireRules('!room:local')).rejects.toThrow('accept')
    vi.mocked(actions.service).mockRejectedValue(new Error('offline'))
    await expect(actions.requireRules('!room:local')).rejects.toThrow('offline')
  })
  it('does not join with an outdated acceptance', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      rules: 'Updated rules',
      version: 'v2',
      accepted: false,
    })
    expect(await actions.joinGroup('!room:local', 'v1')).toMatchObject({
      needsAcceptance: true,
      version: 'v2',
    })
    expect(client.joinRoom).not.toHaveBeenCalled()
  })
  it('blocks DMs before the recipient joins the profile', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockResolvedValue({ membership: 'invite' } as never)
    await expect(actions.sendDm('@person:local', 'Hello')).rejects.toThrow('Connect')
    expect(client.sendEvent).not.toHaveBeenCalled()
  })
  it('refuses edits to another author’s post', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    client.doRequest.mockResolvedValue({
      sender: '@other:local',
      type: 'au.heard.post',
      content: { body: 'hello' },
    })
    await expect(actions.editPost('!room:local', '$event', 'new')).rejects.toThrow('author')
    expect(client.sendEvent).not.toHaveBeenCalled()
  })
  it('preserves images when editing text', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    const images = [{ url: 'mxc://local/image' }]
    client.doRequest.mockResolvedValue({
      sender: '@ai.salem:local',
      type: 'au.heard.post',
      content: { body: 'hello', images, version: 1 },
    })
    await actions.editPost('!room:local', '$event', 'new')
    expect(client.sendEvent).toHaveBeenCalledWith(
      '!room:local',
      'au.heard.post',
      expect.objectContaining({
        'm.new_content': expect.objectContaining({ images, body: 'new' }),
      }),
    )
  })
  it('preserves legacy group image attachments when editing text', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    client.doRequest.mockResolvedValue({
      sender: '@ai.salem:local',
      type: 'm.room.message',
      content: {
        body: 'photo.png',
        msgtype: 'm.image',
        url: 'mxc://local/photo',
        info: { mimetype: 'image/png', size: 12 },
      },
    })
    await actions.editPost('!room:local', '$event', 'Caption')
    expect(client.sendEvent).toHaveBeenCalledWith(
      '!room:local',
      'm.room.message',
      expect.objectContaining({
        'm.new_content': expect.objectContaining({
          body: 'Caption',
          images: [expect.objectContaining({ url: 'mxc://local/photo' })],
        }),
      }),
    )
  })
})

describe('automatic connection policy', () => {
  it('accepts humans and AI independently without accepting unrelated invitations', async () => {
    const { actions } = setup()
    vi.spyOn(actions, 'connectionPolicy').mockResolvedValue({ humans: true, agents: false })
    vi.spyOn(actions, 'requests').mockResolvedValue({
      invitations: [],
      currentConnections: [],
      connections: [
        { userId: '@human:local', name: 'Human' },
        { userId: '@ai.creator:local', name: 'Creator' },
        { userId: '@agent.assistant:local', name: 'Assistant' },
      ],
    })
    const accept = vi.spyOn(actions, 'acceptConnection').mockResolvedValue({
      status: 'requested',
      joined: false,
      requested: true,
      roomId: '!r:local',
    })
    await actions.autoAcceptConnections()
    expect(accept.mock.calls.map((c) => c[0])).toEqual(['@human:local'])
    accept.mockClear()
    vi.mocked(actions.connectionPolicy).mockResolvedValue({ humans: false, agents: true })
    await actions.autoAcceptConnections()
    expect(accept.mock.calls.map((c) => c[0])).toEqual([
      '@ai.creator:local',
      '@agent.assistant:local',
    ])
  })
  it('completes both halves of a connection it initiated', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'connectionPolicy').mockResolvedValue({ humans: false, agents: false })
    client.getAccountData.mockResolvedValue({ users: ['@human:local'] } as never)
    vi.spyOn(actions, 'requests').mockResolvedValue({
      currentConnections: [],
      connections: [{ userId: '@human:local', name: 'Human' }],
      invitations: [
        {
          roomId: '!human-profile:local',
          name: 'Human',
          kind: 'profile',
          status: 'invited',
          state: [
            {
              type: 'm.room.canonical_alias',
              state_key: '',
              sender: '@human:local',
              content: { alias: '#u.human:local' },
            },
            {
              type: 'm.room.member',
              state_key: '@ai.salem:local',
              sender: '@human:local',
              content: { membership: 'invite' },
            },
          ],
        },
      ],
    })
    const accept = vi.spyOn(actions, 'acceptInvitation').mockResolvedValue({
      roomId: '!human-profile:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    const acceptConnection = vi.spyOn(actions, 'acceptConnection').mockResolvedValue({
      roomId: '!human-profile:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    await actions.autoAcceptConnections()
    expect(acceptConnection).toHaveBeenCalledWith('@human:local')
    expect(accept).toHaveBeenCalledWith('!human-profile:local')
  })
})

describe('retry-safe connections', () => {
  it('accepts a reciprocal profile invitation when no knock remains', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockRejectedValue({ errcode: 'M_NOT_FOUND' })
    vi.spyOn(actions, 'requests').mockResolvedValue({
      currentConnections: [],
      connections: [],
      invitations: [
        {
          roomId: '!their:local',
          name: 'Person',
          kind: 'profile',
          status: 'invited',
          state: [
            {
              type: 'm.room.canonical_alias',
              sender: '@person:local',
              state_key: '',
              content: { alias: '#u.person:local' },
            },
            {
              type: 'm.room.member',
              sender: '@person:local',
              state_key: '@ai.salem:local',
              content: { membership: 'invite' },
            },
          ],
        },
      ],
    })
    vi.spyOn(actions, 'requestConnection').mockResolvedValue({
      roomId: '!their:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    expect(await actions.acceptConnection('@person:local')).toMatchObject({ joined: true })
    expect(client.inviteUser).toHaveBeenCalledWith('@person:local', '!own:local')
  })
  it('joins an existing invitation instead of knocking again', async () => {
    const { actions, client } = setup()
    Object.assign(client, { setAccountData: vi.fn() })
    client.doRequest.mockResolvedValue({ room_id: '!their:local' })
    client.joinRoom.mockResolvedValue('!their:local')
    expect(await actions.requestConnection('@person:local')).toMatchObject({
      joined: true,
      requested: false,
    })
    expect(
      client.doRequest.mock.calls.some((call) =>
        String((call as unknown[])[1]).includes('/knock/'),
      ),
    ).toBe(false)
  })
  it('does not turn a failed post-join rules check into a knock', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'rules').mockResolvedValue({ rules: '', version: null, accepted: true })
    vi.spyOn(actions, 'requireRules').mockRejectedValue({ errcode: 'M_FORBIDDEN' })
    await expect(actions.joinGroup('!room:local')).rejects.toMatchObject({ errcode: 'M_FORBIDDEN' })
    expect(client.doRequest).not.toHaveBeenCalled()
  })
})

it('accepts a stripped direct invite only after verifying encrypted two-person DM state', async () => {
  const { actions, client } = setup()
  vi.spyOn(actions, 'requests').mockResolvedValue({
    connections: [],
    currentConnections: [],
    invitations: [
      {
        roomId: '!dm:local',
        name: undefined,
        kind: 'dm',
        status: 'invited',
        state: [
          {
            type: 'm.room.member',
            sender: '@person:local',
            state_key: '@ai.salem:local',
            content: { membership: 'invite', is_direct: true },
          },
        ],
      },
    ],
  })
  const extended = Object.assign(client, {
    getJoinedRoomMembers: vi.fn(async () => ['@person:local', '@ai.salem:local']),
    leaveRoom: vi.fn(),
    setAccountData: vi.fn(),
  })
  client.getRoomStateEvent.mockImplementation(
    async (...args: unknown[]) =>
      (args[1] === 'au.heard.group'
        ? { kind: 'dm', allowAgents: true }
        : { algorithm: 'm.megolm.v1.aes-sha2' }) as never,
  )
  await actions.acceptInvitation('!dm:local')
  expect(extended.setAccountData).toHaveBeenCalledWith('m.direct', {
    '@person:local': ['!dm:local'],
  })
  client.getRoomStateEvent.mockResolvedValue({ kind: 'shared', allowAgents: true })
  await expect(actions.acceptInvitation('!dm:local')).rejects.toThrow('two-person DM')
  expect(extended.leaveRoom).toHaveBeenCalledWith('!dm:local')
})
