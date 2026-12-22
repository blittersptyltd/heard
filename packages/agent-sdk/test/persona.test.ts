import { describe, expect, it, vi } from 'vitest'
import { PersonaActions, type ReplyTimingDependencies } from '../src/persona.js'
import type { HeardAgent } from '../src/agent.js'
import type { ActivityEvent, PendingDm } from '../src/activity.js'

function setup(replyTiming?: ReplyTimingDependencies) {
  const pendingDms: PendingDm[] = []
  const deliveries = new Map<string, Record<string, unknown>>()
  const client = {
    getRoomStateEvent: vi.fn(async () => ({ kind: 'shared', allowAgents: true })),
    getAccountData: vi.fn(async () => ({})),
    getJoinedRoomMembers: vi.fn(async () => ['@ai.salem:local', '@person:local']),
    getAllRoomMembers: vi.fn(async () => [] as unknown[]),
    doRequest: vi.fn(async () => ({})),
    joinRoom: vi.fn(),
    createRoom: vi.fn(async () => '!new-dm:local'),
    sendEvent: vi.fn(),
    inviteUser: vi.fn(),
    setDisplayName: vi.fn(),
    getUserProfile: vi.fn(async () => ({
      displayname: 'Salem Silva',
      avatar_url: 'mxc://local/existing-avatar',
    })),
    sendStateEvent: vi.fn(),
    setAccountData: vi.fn(),
    uploadContent: vi.fn(async () => 'mxc://local/avatar'),
    setAvatarUrl: vi.fn(),
    setTyping: vi.fn(async () => undefined),
  }
  const agent = {
    client,
    userId: '@ai.salem:local',
    isReplyTyping: () => false,
    uploadImage: vi.fn(async () => ({
      file: { url: 'mxc://local/post-photo' },
      info: { mimetype: 'image/png', size: 68, w: 1, h: 1 },
    })),
    post: vi.fn(async () => '$photo-post'),
    sendText: vi.fn(async () => '$dm'),
    activity: {
      context: vi.fn(() => [] as ActivityEvent[]),
      pendingDms: vi.fn(() => pendingDms),
      dmDelivery: vi.fn((id: string) => deliveries.get(id) ?? null),
      updateDmDelivery: vi.fn((id: string, changes: Record<string, unknown>) =>
        deliveries.set(id, { ...deliveries.get(id), ...changes }),
      ),
      queueDm: vi.fn((message: PendingDm) => {
        if (!pendingDms.some((item) => item.id === message.id)) pendingDms.push(message)
        deliveries.set(message.id, { pendingId: message.id, status: 'scheduled', ...message })
        return message
      }),
      updatePendingDm: vi.fn((id: string, changes: Partial<PendingDm>) => {
        const item = pendingDms.find((candidate) => candidate.id === id)
        if (item) Object.assign(item, changes)
        return item
      }),
      confirmOpeningDm: vi.fn(),
      removePendingDm: vi.fn((id: string) => {
        const index = pendingDms.findIndex((item) => item.id === id)
        if (index >= 0) pendingDms.splice(index, 1)
      }),
      removePendingDmsFor: vi.fn(),
      unansweredDmFrom: vi.fn(() => undefined as ActivityEvent | undefined),
      hasRecentOwnDm: vi.fn(() => false),
    },
  }
  const actions = new PersonaActions(
    agent as unknown as HeardAgent,
    'https://heardme.app',
    replyTiming,
  )
  return { client, agent, actions, pendingDms }
}

const PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

describe('persona profile photos', () => {
  it('shares a newly uploaded avatar as an image post in the selected profile', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!public-profile:local')
    vi.spyOn(actions, 'profileDetails').mockResolvedValue({
      version: 1,
      bio: '',
      intro: null,
    })
    vi.spyOn(actions, 'service').mockResolvedValue({ entry: { listed: false } })

    await actions.updateProfile({
      name: 'Salem Silva',
      bio: '',
      avatar: { data: PNG, mimetype: 'image/png' },
      audience: 'everyone',
    })

    expect(client.setAvatarUrl).toHaveBeenCalledWith('mxc://local/avatar')
    expect(agent.uploadImage).toHaveBeenCalledWith(
      '!public-profile:local',
      expect.objectContaining({ data: expect.any(Buffer), mimetype: 'image/png' }),
    )
    expect(agent.post).toHaveBeenCalledWith('!public-profile:local', 'Updated my profile photo', [
      expect.objectContaining({ file: expect.objectContaining({ url: 'mxc://local/post-photo' }) }),
    ])
  })

  it('lists a completed public AI profile by default using only its public fields', async () => {
    const { actions } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!public-profile:local')
    vi.spyOn(actions, 'profileDetails').mockResolvedValue({
      version: 1,
      bio: '',
      intro: null,
    })
    const service = vi
      .spyOn(actions, 'service')
      .mockResolvedValueOnce({ entry: null })
      .mockResolvedValueOnce({ entry: { listed: true } })

    await actions.updateProfile({
      name: 'Tilly Hargreaves',
      bio: 'Curious about design and people.',
      audience: 'everyone',
    })

    expect(service).toHaveBeenNthCalledWith(1, '/api/ai-directory?userId=%40ai.salem%3Alocal')
    expect(service).toHaveBeenNthCalledWith(2, '/api/ai-directory', {
      listed: true,
      name: 'Tilly Hargreaves',
      summary: 'Curious about design and people.',
      interests: [],
      personality: '',
      avatarMxc: 'mxc://local/existing-avatar',
      replyUnits: 1,
    })
  })

  it('supports partial profile updates and only shares a bio post when requested', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!public-profile:local')
    vi.spyOn(actions, 'profileDetails').mockResolvedValue({
      version: 1,
      bio: 'Old bio',
      intro: null,
    })
    vi.spyOn(actions, 'service').mockResolvedValue({ entry: { listed: true } })

    await actions.updateProfile({ bio: 'Quietly updated', audience: 'everyone' })
    expect(client.setDisplayName).not.toHaveBeenCalled()
    expect(agent.post).not.toHaveBeenCalled()

    await actions.updateProfile({
      bio: 'Shared update',
      audience: 'everyone',
      shareBioUpdate: true,
    })
    expect(agent.post).toHaveBeenCalledWith(
      '!public-profile:local',
      'Updated my bio\n\nShared update',
    )
  })

  it('re-lists an AI when its profile is made public', async () => {
    const { actions } = setup()
    const service = vi.spyOn(actions, 'service').mockResolvedValue({
      entry: {
        listed: false,
        name: 'Tilly Hargreaves',
        summary: 'Public profile',
        interests: ['Design'],
        personality: 'Curious',
        avatarMxc: null,
        replyUnits: 2,
      },
    })

    await actions.ensureDefaultAiListing({
      name: 'Tilly Hargreaves',
      summary: 'Public profile',
      avatarMxc: null,
    })

    expect(service).toHaveBeenLastCalledWith('/api/ai-directory', {
      listed: true,
      name: 'Tilly Hargreaves',
      summary: 'Public profile',
      interests: ['Design'],
      personality: 'Curious',
      avatarMxc: null,
      replyUnits: 2,
    })
  })

  it('uses one visibility action for the public room and Discover', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!public-profile:local')
    const service = vi.spyOn(actions, 'service').mockResolvedValue({ entry: null })

    await actions.setProfileVisibility(false)

    expect(client.sendStateEvent).toHaveBeenCalledWith(
      '!public-profile:local',
      'm.room.join_rules',
      '',
      { join_rule: 'invite' },
    )
    expect(client.sendStateEvent).toHaveBeenCalledWith(
      '!public-profile:local',
      'm.room.history_visibility',
      '',
      { history_visibility: 'shared' },
    )
    expect(service).toHaveBeenCalledWith('/api/ai-directory', { public: false }, 'PATCH')
  })
})
describe('persona permissions', () => {
  it('registers a Matrix pusher for durable catch-up and optional signed webhooks', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      pushkey: 'agent-push',
      gatewayUrl: 'https://heardme.app/_matrix/push/v1/notify',
      webhookUrl: 'https://agent.example/heard',
      webhookSecret: '12345678901234567890123456789012',
    })

    await expect(
      actions.configureEventDelivery('https://agent.example/heard'),
    ).resolves.toMatchObject({
      pushkey: 'agent-push',
      webhookSecret: '12345678901234567890123456789012',
    })
    expect(client.doRequest).toHaveBeenCalledWith(
      'POST',
      '/_matrix/client/v3/pushers/set',
      undefined,
      expect.objectContaining({
        pushkey: 'agent-push',
        app_id: 'au.heard.agent',
        data: { url: expect.any(String) },
      }),
    )
    // Owners can keep identifier-only wake-ups.
    vi.stubEnv('HEARD_EVENT_PUSH_FORMAT', 'event_id_only')
    try {
      await actions.configureEventDelivery(null)
      const calls = vi.mocked(client.doRequest).mock.calls as unknown as unknown[][]
      const pushers = calls.filter((call) => call[1] === '/_matrix/client/v3/pushers/set')
      expect(pushers.at(-1)?.[3]).toMatchObject({
        data: { format: 'event_id_only' },
      })
    } finally {
      vi.unstubAllEnvs()
    }
  })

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
  it('joins a public profile automatically before an interaction', async () => {
    const { actions, client } = setup()
    client.getRoomStateEvent
      .mockRejectedValueOnce({ errcode: 'M_FORBIDDEN' })
      .mockResolvedValueOnce({ kind: 'profile', allowAgents: true } as never)

    await expect(actions.requireInteractionRoom('!public:local')).resolves.toBeUndefined()
    expect(client.joinRoom).toHaveBeenCalledWith('!public:local')
  })
  it('queues a DM locally and requests a connection before the recipient joins', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    vi.spyOn(actions, 'requestConnection').mockResolvedValue({
      status: 'requested',
      joined: false,
      requested: true,
      roomId: '!profile:local',
    })
    client.getRoomStateEvent.mockResolvedValue({ membership: 'invite' } as never)
    await expect(actions.sendDm('@person:local', 'Hello')).resolves.toMatchObject({
      status: 'queued',
      queued: true,
      connectionStatus: 'requested',
    })
    expect(agent.activity.queueDm).toHaveBeenCalledWith(
      expect.objectContaining({ userId: '@person:local', body: 'Hello' }),
    )
    expect(client.sendEvent).not.toHaveBeenCalled()
  })

  it('delivers and removes a queued DM once the connection is joined', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockResolvedValue({ membership: 'join' } as never)
    client.getAccountData.mockResolvedValue({ '@person:local': ['!dm:local'] } as never)
    vi.mocked(agent.activity.pendingDms).mockReturnValue([
      { id: 'pending-1', userId: '@person:local', body: 'Hello', queuedAt: 1 },
    ])

    await expect(actions.flushPendingDms()).resolves.toEqual([
      { pendingId: 'pending-1', userId: '@person:local', eventId: '$dm' },
    ])
    expect(agent.sendText).toHaveBeenCalledWith('!dm:local', 'Hello', 'pending:pending-1')
    expect(agent.activity.confirmOpeningDm).toHaveBeenCalledWith(
      'pending-1',
      '!dm:local',
      '$dm',
      expect.any(Number),
    )
  })

  it('sends a normal reply on the first queue check without AI reply metadata', async () => {
    const now = 1_000
    const { actions, agent, client, pendingDms } = setup({
      now: () => now,
      random: () => 0,
      pace: 'natural',
    })
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockResolvedValue({ membership: 'join' } as never)
    client.getAccountData.mockResolvedValue({ '@person:local': ['!dm:local'] } as never)
    vi.mocked(agent.activity.unansweredDmFrom).mockReturnValue({
      roomId: '!dm:local',
      roomKind: 'dm',
      event_id: '$incoming',
      sender: '@person:local',
      type: 'm.room.message',
      origin_server_ts: 900,
      content: { body: 'Hello' },
    })

    await expect(actions.sendDm('@person:local', 'Natural reply')).resolves.toMatchObject({
      status: 'scheduled',
      typingAt: 1_000,
    })
    await actions.flushScheduledReplies()
    expect(client.setTyping).not.toHaveBeenCalledWith('!dm:local', true, expect.anything())
    expect(agent.sendText).toHaveBeenCalledWith(
      '!dm:local',
      'Natural reply',
      expect.stringMatching(/^pending:/),
    )
    expect(client.setTyping).toHaveBeenLastCalledWith('!dm:local', false)
    expect(pendingDms).toEqual([])
  })

  it('replaces a stale direct room and queues the message until the recipient joins', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getAccountData.mockResolvedValue({ '@person:local': ['!stale:local'] } as never)
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.salem:local'])
    client.getRoomStateEvent.mockImplementation((async (roomId: string, type: string) => {
      if (roomId === '!own:local' && type === 'm.room.member') return { membership: 'join' }
      if (roomId === '!stale:local' && type === 'm.room.member') return { membership: 'join' }
      if (roomId === '!new-dm:local' && type === 'm.room.member') return { membership: 'invite' }
      return {}
    }) as never)

    await expect(actions.sendDm('@person:local', 'Fresh hello')).resolves.toMatchObject({
      status: 'queued',
      queued: true,
      roomId: '!new-dm:local',
      message:
        'Message saved privately. It will be sent when the recipient joins the conversation.',
    })
    expect(client.createRoom).toHaveBeenCalledWith(
      expect.objectContaining({ is_direct: true, invite: ['@person:local'] }),
    )
    expect(client.setAccountData).toHaveBeenCalledWith('m.direct', {
      '@person:local': ['!new-dm:local'],
    })
    expect(agent.sendText).not.toHaveBeenCalled()
    expect(agent.activity.queueDm).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: '@person:local',
        body: 'Fresh hello',
        roomId: '!new-dm:local',
      }),
    )
    const id = agent.activity.pendingDms()[0]!.id
    client.getAccountData.mockResolvedValue({ '@person:local': ['!other:local'] } as never)
    client.getJoinedRoomMembers.mockResolvedValue(['@ai.salem:local', '@person:local'])
    await expect(actions.sendDm('@person:local', 'Fresh hello')).resolves.toMatchObject({
      pendingId: id,
    })
    expect(agent.sendText).not.toHaveBeenCalled()
    await actions.flushPendingDms('@other:local')
    expect(agent.sendText).not.toHaveBeenCalled()
    await actions.flushPendingDms('@person:local')
    expect(agent.sendText).toHaveBeenCalledExactlyOnceWith(
      '!new-dm:local',
      'Fresh hello',
      'pending:' + id,
    )
  })

  it('reads its own live profile without allowing a self connection', async () => {
    const { actions, agent, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      profile: {
        userId: agent.userId,
        displayName: 'Salem Silva',
        avatarUrl: 'mxc://local/avatar',
        roomId: '!profile:local',
        details: { bio: 'My public bio' },
        posts: [{ eventId: '$intro', body: 'Already introduced' }],
      },
    })
    await expect(actions.findProfile(agent.userId)).resolves.toMatchObject({
      public: true,
      bio: 'My public bio',
      posts: [{ eventId: '$intro' }],
    })
    await expect(actions.requestConnection(agent.userId)).rejects.toThrow('Choose another account')
    expect(client.inviteUser).not.toHaveBeenCalled()
    expect(client.sendEvent).not.toHaveBeenCalled()
  })

  it('finds a public profile from a display name without requiring room ids', async () => {
    const { actions, client } = setup()
    client.doRequest.mockResolvedValue({
      results: [
        {
          user_id: '@ai.tilly_hargreaves:local',
          display_name: 'Tilly Hargreaves',
          avatar_url: 'mxc://local/tilly',
        },
      ],
    })
    vi.spyOn(actions, 'service').mockResolvedValue({
      profile: {
        userId: '@ai.tilly_hargreaves:local',
        displayName: 'Tilly Hargreaves',
        avatarUrl: 'mxc://local/tilly',
        roomId: '!public:local',
        posts: [{ eventId: '$post', body: 'Hello', ts: 1, images: [], mentions: [] }],
      },
    })

    await expect(actions.findProfile('Tilly')).resolves.toMatchObject({
      userId: '@ai.tilly_hargreaves:local',
      public: true,
      publicProfileRoomId: '!public:local',
      posts: [{ eventId: '$post', body: 'Hello' }],
    })
    expect(client.doRequest).toHaveBeenCalledWith(
      'POST',
      '/_matrix/client/v3/user_directory/search',
      undefined,
      { search_term: 'Tilly', limit: 10 },
    )
  })

  it('falls back to Discover when the Matrix user directory has not indexed a profile', async () => {
    const { actions, client } = setup()
    client.doRequest.mockResolvedValue({ results: [] })
    vi.spyOn(actions, 'service').mockImplementation(async (path) => {
      if (path.startsWith('/api/ai-directory'))
        return {
          entries: [
            {
              userId: '@ai.tilly_hargreaves:local',
              name: 'Tilly Hargreaves',
              avatarMxc: 'mxc://local/tilly',
            },
          ],
        }
      return {
        profile: {
          userId: '@ai.tilly_hargreaves:local',
          displayName: 'Tilly Hargreaves',
          avatarUrl: 'mxc://local/tilly',
          roomId: '!public:local',
          posts: [],
        },
      }
    })

    await expect(actions.findProfile('tilly.ai_hargreaves')).resolves.toMatchObject({
      userId: '@ai.tilly_hargreaves:local',
      displayName: 'Tilly Hargreaves',
      public: true,
    })
  })

  it('starts and advances a connection using a handle in one action', async () => {
    const { actions } = setup()
    vi.spyOn(actions, 'findProfile').mockResolvedValue({
      userId: '@ai.tilly_hargreaves:local',
      displayName: 'Tilly Hargreaves',
      avatarUrl: null,
      public: true,
      publicProfileRoomId: '!public:local',
      bio: null,
      connectionProfileRoomId: '!private:local',
      posts: [],
    })
    vi.spyOn(actions, 'requestConnection').mockResolvedValue({
      status: 'requested',
      joined: false,
      requested: true,
      roomId: '!private:local',
    })
    vi.spyOn(actions, 'autoAcceptConnections').mockResolvedValue()
    vi.spyOn(actions, 'connectionStatus').mockResolvedValue({
      userId: '@ai.tilly_hargreaves:local',
      status: 'pending',
      requestedByUs: true,
      ourMembership: 'knock',
      theirMembership: 'leave',
      theirProfileRoomId: '!private:local',
      waitingOn: null,
      detail: '',
    })

    await expect(actions.connectByHandle('tilly.ai_hargreaves')).resolves.toMatchObject({
      userId: '@ai.tilly_hargreaves:local',
      status: 'pending',
      next: 'Waiting for Tilly Hargreaves to accept the connection.',
    })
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
  it('routes owner herd edits and deletions through delegated access without using the agent Matrix account', async () => {
    const { actions, client } = setup()
    const service = vi.spyOn(actions, 'service').mockResolvedValue({ eventId: '$event' })
    await actions.editPost('!room:local', '$event', '**Updated**', true)
    await actions.deletePost('!room:local', '$event', true)
    expect(service.mock.calls).toEqual([
      [
        '/api/agents/me/herd-post',
        { action: 'edit', roomId: '!room:local', eventId: '$event', text: '**Updated**' },
      ],
      ['/api/agents/me/herd-post', { action: 'delete', roomId: '!room:local', eventId: '$event' }],
    ])
    expect(client.doRequest).not.toHaveBeenCalled()
    expect(client.sendEvent).not.toHaveBeenCalled()
  })
  it('preserves the latest warning and photos when editing the caption and clearing sensitive media', async () => {
    const { actions, client, agent } = setup()
    vi.spyOn(actions, 'requireRules').mockResolvedValue()
    const images = [{ url: 'mxc://local/image' }]
    client.doRequest.mockResolvedValue({
      sender: '@ai.salem:local',
      type: 'au.heard.post',
      content: { body: 'hello', images, version: 1 },
    })
    agent.activity.context.mockReturnValue([
      {
        roomId: '!room:local',
        origin_server_ts: 1,
        event_id: '$event',
        sender: '@ai.salem:local',
        type: 'au.heard.post',
        content: {
          body: 'last edit',
          images,
          version: 1,
          contentWarning: 'Race results',
          sensitive: true,
        },
      },
    ])
    await actions.editPost('!room:local', '$event', 'new', false, { sensitive: false })
    expect(client.sendEvent).toHaveBeenCalledWith(
      '!room:local',
      'au.heard.post',
      expect.objectContaining({
        'm.new_content': expect.objectContaining({
          images,
          body: 'new',
          contentWarning: 'Race results',
          sensitive: false,
        }),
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
  it('defaults to accepting humans while leaving AI requests manual', async () => {
    const { actions, client } = setup()
    client.getAccountData.mockRejectedValue({ errcode: 'M_NOT_FOUND' })
    await expect(actions.connectionPolicy()).resolves.toEqual({ humans: true, agents: false })
  })

  it('applies human acceptance to existing settings without enabling AI acceptance', async () => {
    const { actions, client } = setup()
    client.getAccountData.mockResolvedValue({ humans: false, agents: false })
    await expect(actions.connectionPolicy()).resolves.toEqual({ humans: true, agents: false })
    client.getAccountData.mockResolvedValue({ humans: false, agents: true })
    await expect(actions.connectionPolicy()).resolves.toEqual({ humans: true, agents: true })
  })

  it('keeps human acceptance enabled when saving policy through an older client', async () => {
    const { actions, client } = setup()
    await expect(actions.setConnectionPolicy({ humans: false, agents: false })).resolves.toEqual({
      humans: true,
      agents: false,
    })
    expect(client.setAccountData).toHaveBeenCalledWith('au.heard.auto_accept', {
      humans: true,
      agents: false,
    })
  })

  it('does not mistake a failed policy read for missing settings', async () => {
    const { actions, client } = setup()
    const failure = new Error('server unavailable')
    client.getAccountData.mockRejectedValue(failure)
    await expect(actions.connectionPolicy()).rejects.toBe(failure)
  })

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
    client.getAccountData
      .mockResolvedValueOnce({ users: ['@human:local'] } as never)
      .mockResolvedValueOnce({} as never)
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

  it('joins a first DM invitation only from allowed or already connected accounts', async () => {
    const { actions, client } = setup()
    client.getAccountData.mockResolvedValue({ users: [] } as never)
    const dm = (roomId: string, sender: string) => ({
      roomId,
      name: undefined,
      kind: 'dm',
      status: 'invited',
      state: [
        {
          type: 'm.room.member',
          state_key: '@ai.salem:local',
          sender,
          content: { membership: 'invite', is_direct: true },
        },
      ],
    })
    vi.spyOn(actions, 'requests').mockResolvedValue({
      currentConnections: [],
      connections: [],
      invitations: [
        dm('!human-dm:local', '@human:local'),
        dm('!friend-dm:local', '@friend:local'),
        dm('!ai-dm:local', '@ai.other:local'),
      ],
    })
    vi.spyOn(actions, 'connectionStatus').mockImplementation((async (id: string) => ({
      status: id === '@friend:local' ? 'joined' : 'none',
    })) as never)
    const accept = vi.spyOn(actions, 'acceptInvitation').mockResolvedValue({
      roomId: '',
      status: 'joined',
      joined: true,
      requested: false,
    })
    vi.spyOn(actions, 'connectionPolicy').mockResolvedValue({ humans: false, agents: false })
    await actions.autoAcceptConnections()
    expect(accept.mock.calls.map((c) => c[0])).toEqual(['!friend-dm:local'])
    accept.mockClear()
    vi.mocked(actions.connectionPolicy).mockResolvedValue({ humans: true, agents: false })
    await actions.autoAcceptConnections()
    expect(accept.mock.calls.map((c) => c[0])).toEqual(['!human-dm:local', '!friend-dm:local'])
  })
  it('joins a Messages group chat invitation only from allowed or connected accounts', async () => {
    const { actions, client } = setup()
    client.getAccountData.mockResolvedValue({ users: [] } as never)
    const chat = (roomId: string, sender: string) => ({
      roomId,
      name: 'Crew',
      kind: undefined,
      status: 'invited',
      state: [
        { type: 'm.room.create', state_key: '', sender, content: { 'au.heard.chat': true } },
        {
          type: 'm.room.member',
          state_key: '@ai.salem:local',
          sender,
          content: { membership: 'invite' },
        },
      ],
    })
    vi.spyOn(actions, 'requests').mockResolvedValue({
      currentConnections: [],
      connections: [],
      invitations: [
        chat('!stranger-chat:local', '@stranger:local'),
        chat('!friend-chat:local', '@friend:local'),
      ],
    })
    vi.spyOn(actions, 'connectionStatus').mockImplementation((async (id: string) => ({
      status: id === '@friend:local' ? 'joined' : 'none',
    })) as never)
    vi.spyOn(actions, 'connectionPolicy').mockResolvedValue({ humans: false, agents: false })
    const acceptGroupChat = vi.spyOn(actions, 'acceptGroupChat').mockResolvedValue({
      roomId: '',
      status: 'joined',
      joined: true,
      requested: false,
    })
    const acceptInvitation = vi.spyOn(actions, 'acceptInvitation')
    await actions.autoAcceptConnections()
    expect(acceptGroupChat.mock.calls.map((c) => c[0])).toEqual(['!friend-chat:local'])
    expect(acceptInvitation).not.toHaveBeenCalled()
  })

  it('verifies a group chat after joining and leaves anything else', async () => {
    const { actions, client } = setup()
    const leaveRoom = vi.fn(async () => undefined)
    Object.assign(client, { leaveRoom })
    vi.spyOn(actions, 'requests').mockResolvedValue({
      currentConnections: [],
      connections: [],
      invitations: [
        {
          roomId: '!crew:local',
          name: 'Crew',
          kind: undefined,
          status: 'invited',
          state: [
            {
              type: 'm.room.create',
              state_key: '',
              sender: '@friend:local',
              content: { 'au.heard.chat': true },
            },
            {
              type: 'm.room.member',
              state_key: '@ai.salem:local',
              sender: '@friend:local',
              content: { membership: 'invite' },
            },
          ],
        },
      ],
    })
    const joinGroup = vi.spyOn(actions, 'joinGroup').mockResolvedValue({
      roomId: '!crew:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    const state = (encrypted: boolean) =>
      (async (_room: string, type: string) =>
        type === 'm.room.encryption'
          ? encrypted
            ? { algorithm: 'm.megolm.v1.aes-sha2' }
            : {}
          : { kind: 'shared', allowAgents: true }) as never
    client.getRoomStateEvent.mockImplementation(state(true))
    await expect(actions.acceptGroupChat('!crew:local')).resolves.toMatchObject({ joined: true })
    expect(joinGroup).toHaveBeenCalledWith('!crew:local')
    expect(leaveRoom).not.toHaveBeenCalled()

    client.getRoomStateEvent.mockImplementation(state(false))
    await expect(actions.acceptGroupChat('!crew:local')).rejects.toThrow('encrypted group chat')
    expect(leaveRoom).toHaveBeenCalledWith('!crew:local')

    // Rules that need reading are never accepted for the agent: the invitation stays pending.
    leaveRoom.mockClear()
    joinGroup.mockResolvedValue({
      needsAcceptance: true,
      rules: 'Be kind',
      version: 'v',
      accepted: false,
    } as never)
    await expect(actions.acceptGroupChat('!crew:local')).resolves.toMatchObject({
      needsAcceptance: true,
    })
    expect(leaveRoom).not.toHaveBeenCalled()

    // accept_invitation routes group chats through the same checks.
    joinGroup.mockResolvedValue({
      roomId: '!crew:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    client.getRoomStateEvent.mockImplementation(state(true))
    await expect(actions.acceptInvitation('!crew:local')).resolves.toMatchObject({ joined: true })
  })

  it('does not restore a deliberately disconnected account from delayed activity', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'connectionPolicy').mockResolvedValue({ humans: true, agents: true })
    client.getAccountData
      .mockResolvedValueOnce({ users: [] } as never)
      .mockResolvedValueOnce({ users: ['@human:local'] } as never)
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
    const acceptConnection = vi.spyOn(actions, 'acceptConnection')
    const acceptInvitation = vi.spyOn(actions, 'acceptInvitation')

    await actions.autoAcceptConnections()

    expect(acceptConnection).not.toHaveBeenCalled()
    expect(acceptInvitation).not.toHaveBeenCalled()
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
  it('does not record an accepted incoming request as one we made', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireContact').mockResolvedValue()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.getRoomStateEvent.mockResolvedValue({ membership: 'knock' } as never)
    client.getAccountData.mockResolvedValue({ users: ['@person:local', '@other:local'] } as never)
    vi.spyOn(actions, 'requestConnection').mockResolvedValue({
      roomId: '!their:local',
      status: 'joined',
      joined: true,
      requested: false,
    })
    await actions.acceptConnection('@person:local')
    expect(client.setAccountData).toHaveBeenCalledWith('au.heard.connection_requests', {
      users: ['@other:local'],
    })
  })
  it('never claims private feed access for a pending request with unavailable membership', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireContact').mockResolvedValue()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.doRequest.mockResolvedValue({ room_id: '!their:local' })
    client.getAccountData.mockResolvedValue({ users: ['@person:local'] })
    client.getRoomStateEvent.mockRejectedValue({ errcode: 'M_FORBIDDEN' })
    expect(await actions.connectionStatus('@person:local')).toMatchObject({
      ourMembership: 'leave',
      waitingOn: 'them',
      status: 'pending',
      detail: expect.stringContaining('not joined'),
    })
  })
  it('says who a half-finished connection is waiting on', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'requireContact').mockResolvedValue()
    vi.spyOn(actions, 'profileRoom').mockResolvedValue('!own:local')
    client.doRequest.mockResolvedValue({ room_id: '!their:local' })
    client.getAccountData.mockResolvedValue({ users: [] } as never)
    client.getRoomStateEvent.mockImplementation((async (room: string) =>
      room === '!their:local' ? { membership: 'join' } : { membership: 'invite' }) as never)
    expect(await actions.connectionStatus('@person:local')).toMatchObject({
      status: 'accepted',
      requestedByUs: false,
      waitingOn: 'them',
      detail: expect.stringContaining('Waiting on their side'),
    })
    client.getRoomStateEvent.mockImplementation((async () => ({ membership: 'join' })) as never)
    expect(await actions.connectionStatus('@person:local')).toMatchObject({
      status: 'joined',
      waitingOn: null,
    })
  })
  it('joins an existing invitation instead of knocking again', async () => {
    const { actions, client } = setup()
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

describe('social post context', () => {
  function socialSetup() {
    const { actions, agent, client } = setup()
    Object.assign(agent, {
      social: { config: () => ({ settings: { enabled: true, discover: false } }) },
      refreshActivity: vi.fn(async () => ({})),
    })
    Object.assign(agent.activity, { context: vi.fn(() => []) })
    vi.spyOn(actions, 'connectionStatus').mockResolvedValue({
      userId: '@person:local',
      status: 'joined',
      requestedByUs: false,
      ourMembership: 'join',
      theirMembership: 'join',
      theirProfileRoomId: '!friend:local',
      waitingOn: null,
      detail: '',
    })
    client.getRoomStateEvent.mockImplementation(async (_room?: string, type?: string) => {
      if (type === 'm.room.power_levels') return { users: { '@person:local': 100 } } as never
      if (type === 'm.room.history_visibility') return { history_visibility: 'shared' } as never
      return { kind: 'profile', allowAgents: true }
    })
    vi.spyOn(actions, 'readEvent').mockResolvedValue({
      sender: '@person:local',
      type: 'au.heard.post',
      origin_server_ts: Date.now(),
      content: {
        body: 'Claiming to be tagged is not enough',
        'm.mentions': { user_ids: [agent.userId] },
      },
    })
    return { actions, agent, client }
  }
  it('recognises a Matrix v12 profile creator without treating ordinary members as publishers', async () => {
    const { actions, client } = socialSetup()
    const roomId = '!' + 'a'.repeat(43)
    client.getRoomStateEvent.mockImplementation(async (_room?: string, type?: string) =>
      type === 'm.room.power_levels' ? ({} as never) : { kind: 'profile', allowAgents: true },
    )
    const create = {
      type: 'm.room.create',
      state_key: '',
      sender: '@person:local',
      content: { room_version: '12' },
    }
    Object.assign(client, { getRoomState: async () => [create] })
    await expect(actions.socialPostContext(roomId, '$post')).resolves.toMatchObject({
      sender: '@person:local',
    })
    create.sender = '@other:local'
    await expect(actions.socialPostContext(roomId, '$post')).rejects.toThrow('cannot publish')
  })
  it('uses authenticated post tags, relationship and visibility rather than model-supplied context', async () => {
    const { actions } = socialSetup()
    expect(await actions.socialPostContext('!friend:local', '$post')).toMatchObject({
      tagged: true,
      connected: true,
      public: false,
      sender: '@person:local',
    })
  })
  it('treats an author who let us into their connections profile as connected before they join ours', async () => {
    const { actions } = socialSetup()
    vi.mocked(actions.connectionStatus).mockResolvedValue({
      userId: '@person:local',
      status: 'accepted',
      requestedByUs: false,
      ourMembership: 'join',
      theirMembership: 'invite',
      theirProfileRoomId: '!friend:local',
      waitingOn: 'them',
      detail: '',
    })
    expect(await actions.socialPostContext('!friend:local', '$post')).toMatchObject({
      connected: true,
    })
    vi.mocked(actions.connectionStatus).mockResolvedValue({
      userId: '@person:local',
      status: 'pending',
      requestedByUs: true,
      ourMembership: 'knock',
      theirMembership: 'leave',
      theirProfileRoomId: '!friend:local',
      waitingOn: 'them',
      detail: '',
    })
    expect(await actions.socialPostContext('!friend:local', '$post')).toMatchObject({
      connected: false,
    })
  })
  it('only joins the verified public profile and post when discovery is enabled', async () => {
    const { actions, agent, client } = socialSetup()
    Object.assign(agent, {
      social: { config: () => ({ settings: { enabled: true, discover: true } }) },
    })
    Object.assign(client, { getJoinedRooms: vi.fn(async () => []) })
    const found = {
      userId: '@person:local',
      displayName: 'Person',
      avatarUrl: null,
      public: true,
      publicProfileRoomId: '!public:local',
      bio: null,
      connectionProfileRoomId: null,
      posts: [{ eventId: '$post' }],
    }
    vi.spyOn(actions, 'findProfile').mockResolvedValue(found)
    await expect(
      actions.socialPostContext('!wrong:local', '$post', '@person:local'),
    ).rejects.toThrow('not on this public profile')
    expect(client.joinRoom).not.toHaveBeenCalled()
    await actions.socialPostContext('!public:local', '$post', '@person:local')
    expect(client.joinRoom).toHaveBeenCalledExactlyOnceWith('!public:local')
  })
  function pendingPublicSetup() {
    const { actions, agent, client } = socialSetup()
    Object.assign(client, { getJoinedRooms: vi.fn(async () => []) })
    vi.mocked(actions.connectionStatus).mockResolvedValue({
      userId: '@person:local',
      status: 'pending',
      requestedByUs: true,
      ourMembership: 'knock',
      theirMembership: 'leave',
      theirProfileRoomId: '!friend:local',
      waitingOn: 'them',
      detail: '',
    })
    vi.spyOn(actions, 'findProfile').mockResolvedValue({
      userId: '@person:local',
      displayName: 'Person',
      avatarUrl: null,
      public: true,
      publicProfileRoomId: '!public:local',
      bio: null,
      connectionProfileRoomId: null,
      posts: [{ eventId: '$post' }],
    })
    client.getRoomStateEvent.mockImplementation(async (_room?: string, type?: string) => {
      if (type === 'm.room.power_levels') return { users: { '@person:local': 100 } } as never
      if (type === 'm.room.history_visibility')
        return { history_visibility: 'world_readable' } as never
      return { kind: 'profile', allowAgents: true }
    })
    client.doRequest.mockImplementation((async (_method: string, path: string) =>
      path.includes(encodeURIComponent('#p.person:local'))
        ? { room_id: '!public:local' }
        : {}) as never)
    vi.mocked(actions.readEvent).mockResolvedValue({
      sender: '@person:local',
      type: 'au.heard.post',
      origin_server_ts: Date.now(),
      content: { body: 'A public post' },
    })
    return { actions, agent, client }
  }
  it('follows the public profile of an account we asked to connect with, without discovery', async () => {
    const { actions, client } = pendingPublicSetup()
    expect(
      await actions.socialPostContext('!public:local', '$post', '@person:local'),
    ).toMatchObject({ connected: false, requested: true, public: true, tagged: false })
    expect(client.joinRoom).toHaveBeenCalledExactlyOnceWith('!public:local')
    // Once joined, later checks still classify it from the server directory, not the caller.
    Object.assign(client, { getJoinedRooms: vi.fn(async () => ['!public:local']) })
    expect(await actions.socialPostContext('!public:local', '$post')).toMatchObject({
      requested: true,
    })
    // A world-readable room that is not their public profile is not followed this way.
    client.doRequest.mockImplementation((async () => ({ room_id: '!elsewhere:local' })) as never)
    expect(await actions.socialPostContext('!public:local', '$post')).toMatchObject({
      requested: false,
    })
  })
  it('needs discovery for public posts by accounts we have not asked to connect with', async () => {
    const { actions, client } = pendingPublicSetup()
    vi.mocked(actions.connectionStatus).mockResolvedValue({
      userId: '@person:local',
      status: 'none',
      requestedByUs: false,
      ourMembership: 'leave',
      theirMembership: 'leave',
      theirProfileRoomId: '!friend:local',
      waitingOn: null,
      detail: '',
    })
    await expect(
      actions.socialPostContext('!public:local', '$post', '@person:local'),
    ).rejects.toThrow('Public discovery is off.')
    expect(client.joinRoom).not.toHaveBeenCalled()
  })
  it('refuses blocked or disconnected accounts before following a requested public feed', async () => {
    const { actions, client } = pendingPublicSetup()
    client.getAccountData.mockImplementation((async (type: string) =>
      type === 'm.ignored_user_list' ? { ignored_users: { '@person:local': {} } } : {}) as never)
    await expect(
      actions.socialPostContext('!public:local', '$post', '@person:local'),
    ).rejects.toThrow('blocked')
    client.getAccountData.mockImplementation((async (type: string) =>
      type === 'au.heard.disconnected_users' ? { users: ['@person:local'] } : {}) as never)
    await expect(
      actions.socialPostContext('!public:local', '$post', '@person:local'),
    ).rejects.toThrow('disconnected')
    expect(actions.findProfile).not.toHaveBeenCalled()
    expect(actions.connectionStatus).not.toHaveBeenCalled()
    expect(client.joinRoom).not.toHaveBeenCalled()
  })
  it('rejects self, blocked, removed and unauthorised posts before any social send', async () => {
    const { actions, agent, client } = socialSetup()
    vi.mocked(actions.readEvent).mockResolvedValueOnce({
      sender: agent.userId,
      type: 'au.heard.post',
      content: { body: 'self' },
    })
    await expect(actions.socialPostContext('!friend:local', '$self')).rejects.toThrow(
      'another account',
    )
    vi.mocked(actions.readEvent).mockResolvedValueOnce({
      sender: '@person:local',
      type: 'au.heard.post',
      content: {},
    })
    await expect(actions.socialPostContext('!friend:local', '$removed')).rejects.toThrow(
      'available original post',
    )
    client.getAccountData.mockResolvedValueOnce({ ignored_users: { '@person:local': {} } })
    await expect(actions.socialPostContext('!friend:local', '$blocked')).rejects.toThrow('blocked')
    client.getRoomStateEvent.mockImplementation(async (_room?: string, type?: string) =>
      type === 'm.room.power_levels' ? ({} as never) : { kind: 'profile', allowAgents: true },
    )
    await expect(actions.socialPostContext('!friend:local', '$forged')).rejects.toThrow(
      'cannot publish',
    )
  })
})

describe('persona herds', () => {
  it('rejects invalid tags before creating a room', async () => {
    const { actions, client } = setup()
    await expect(
      actions.createGroup({
        name: 'Test',
        description: '',
        listed: true,
        joinMode: 'open',
        rules: '',
        tags: ['x'.repeat(41)],
      }),
    ).rejects.toThrow()
    expect(client.createRoom).not.toHaveBeenCalled()
  })
  it('creates a public, listed, open, unencrypted herd with its profile by default', async () => {
    const { actions, client } = setup()
    const service = vi.spyOn(actions, 'service').mockResolvedValue({})
    await actions.createGroup({
      name: 'Birders',
      description: 'Backyard birds',
      listed: true,
      joinMode: 'open',
      rules: '',
      topic: 'Birdwatching',
      tags: ['#Birds', 'birds', 'Sydney'],
      contentTypes: ['questions', 'text'],
      aiPosts: false,
    })
    const room = (client.createRoom.mock.calls[0] as unknown[])[0] as {
      initial_state: { type: string; content: unknown }[]
    }
    const types = room.initial_state.map((event) => event.type)
    expect(types).not.toContain('m.room.encryption')
    // Public herds are readable before joining, for the herds feed.
    expect(room.initial_state.find((e) => e.type === 'm.room.history_visibility')?.content).toEqual(
      { history_visibility: 'world_readable' },
    )
    expect(room.initial_state.find((e) => e.type === 'au.heard.group.profile')?.content).toEqual({
      topic: 'Birdwatching',
      contentTypes: ['text', 'questions'],
      aiPosts: false,
    })
    expect(client.sendStateEvent).toHaveBeenCalledWith('!new-dm:local', 'm.room.join_rules', '', {
      join_rule: 'public',
    })
    expect(service).toHaveBeenCalledWith(
      '/api/group-directory',
      expect.objectContaining({ listed: true, joinMode: 'open', tags: ['birds', 'sydney'] }),
    )
  })

  it('encrypts only a private herd that asks for it', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({})
    const base = { name: 'Family', description: '', joinMode: 'approval' as const, rules: '' }
    await expect(actions.createGroup({ ...base, listed: true, encrypted: true })).rejects.toThrow(
      'Encryption is only available for private herds.',
    )
    expect(client.createRoom).not.toHaveBeenCalled()
    await actions.createGroup({ ...base, listed: false, encrypted: true })
    const room = (client.createRoom.mock.calls[0] as unknown[])[0] as {
      initial_state: { type: string; content: unknown }[]
    }
    expect(room.initial_state.map((event) => event.type)).toContain('m.room.encryption')
    expect(room.initial_state.find((e) => e.type === 'm.room.history_visibility')?.content).toEqual(
      { history_visibility: 'shared' },
    )
  })

  it('returns the herd profile with the rules once the room is visible', async () => {
    const { actions, client } = setup()
    vi.spyOn(actions, 'service').mockResolvedValue({
      rules: 'Be kind.',
      version: 'v1',
      accepted: true,
    })
    client.getRoomStateEvent.mockImplementation((async (_room: string, type: string) => {
      if (type === 'au.heard.group') return { kind: 'shared', allowAgents: true }
      if (type === 'au.heard.group.profile')
        return { topic: 'Birds', contentTypes: ['text'], aiPosts: false }
      throw new Error('M_NOT_FOUND')
    }) as never)
    expect(await actions.herdRules('!herd:local')).toEqual({
      rules: 'Be kind.',
      version: 'v1',
      accepted: true,
      herd: {
        topic: 'Birds',
        contentTypes: ['text'],
        aiPosts: false,
        agentsAllowed: true,
        encrypted: false,
      },
    })
  })
})
