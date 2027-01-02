import { describe, expect, it } from 'vitest'
import { publishAsOwner, type PublishDeps, type PublishInput } from './post-as-owner'
import type { AgentRow } from './agents'

const OWNER = '@brad:localhost'
const AGENT = '@agent.brad.elon:localhost'
const ROOM = '!profile:localhost'

const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

function row(patch: Partial<AgentRow> = {}): AgentRow {
  return {
    matrix_user_id: AGENT,
    owner_user_id: OWNER,
    display_name: 'Elon',
    runtime_label: 'studio',
    password_ciphertext: 'pw',
    created_at: '2026-09-19T00:00:00Z',
    revoked_at: null,
    can_post_as_owner: true,
    owner_publish_token_ciphertext: 'cipher',
    owner_publish_device_id: 'PUBLISH',
    owner_publish_dedicated: true,
    ...patch,
  }
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status })
}

function deps(agent: AgentRow | null, fetchImpl: PublishDeps['fetch']): PublishDeps {
  return {
    homeserverUrl: 'http://hs.test',
    fetch: fetchImpl,
    get: async (id) => (agent && id === agent.matrix_user_id ? agent : null),
    decrypt: () => 'owner-token',
  }
}

function authOf(init?: RequestInit): string {
  return new Headers(init?.headers).get('authorization') ?? ''
}

/** Homeserver that knows the agent, the owner, and one connections profile room. */
function homeserver(extra?: (path: string, init: RequestInit | undefined) => Response | null) {
  const calls: { path: string; auth: string; body: unknown }[] = []
  const fetchImpl: PublishDeps['fetch'] = async (url, init) => {
    const path = String(url).replace('http://hs.test', '')
    const auth = authOf(init)
    let body: unknown = init?.body
    if (typeof body === 'string') body = JSON.parse(body)
    calls.push({ path, auth, body })
    const special = extra?.(path, init)
    if (special) return special
    if (path.endsWith('/account/whoami')) {
      if (auth === 'Bearer agent-token') return json({ user_id: AGENT })
      if (auth === 'Bearer owner-token') return json({ user_id: OWNER })
      return json({}, 401)
    }
    if (path.endsWith('/account_data/au.heard.profile_room')) return json({ room_id: ROOM })
    if (path.includes('/state/au.heard.group')) {
      return json({ kind: 'profile', version: 1, allowAgents: true })
    }
    if (path.endsWith('/state/m.room.create/?format=event')) return json({ creator: OWNER })
    if (path.includes('/state/m.room.power_levels')) {
      return json({ users: { [OWNER]: 100 }, users_default: 0 })
    }
    if (path.includes('/media/v3/upload')) return json({ content_uri: 'mxc://localhost/pic' })
    if (path.includes('/send/au.heard.post/')) return json({ event_id: '$evt' })
    return json({ err: path }, 404)
  }
  return { fetchImpl, calls }
}

async function publish(
  agent: AgentRow | null,
  input: PublishInput,
  fetchImpl: PublishDeps['fetch'],
) {
  return publishAsOwner(deps(agent, fetchImpl), input)
}

describe('publishAsOwner', () => {
  it('accepts long posts and rejects oversized text before contacting the homeserver', async () => {
    const hs = homeserver()
    const accepted = await publish(
      row(),
      { agentToken: 'agent-token', text: 'a'.repeat(25_000) },
      hs.fetchImpl,
    )
    expect(accepted.status).toBe(200)
    const callsBefore = hs.calls.length
    expect(
      await publish(row(), { agentToken: 'agent-token', text: 'a'.repeat(25_001) }, hs.fetchImpl),
    ).toEqual({ status: 400, error: 'invalid_input' })
    expect(hs.calls).toHaveLength(callsBefore)
  })
  it('rejects the agent when the grant is off', async () => {
    const { fetchImpl, calls } = homeserver()
    const out = await publish(
      row({ can_post_as_owner: false, owner_publish_token_ciphertext: null }),
      { agentToken: 'agent-token', text: 'hello' },
      fetchImpl,
    )
    expect(out).toEqual({ status: 403, error: 'grant_off' })
    expect(calls.some((c) => c.path.includes('/send/'))).toBe(false)
  })

  it('rejects a revoked agent and a token that is not an agent', async () => {
    const hs = homeserver()
    expect(
      await publish(
        row({ revoked_at: '2026-09-20T00:00:00Z' }),
        { agentToken: 'agent-token', text: 'hi' },
        hs.fetchImpl,
      ),
    ).toEqual({ status: 403, error: 'revoked' })
    expect(await publish(null, { agentToken: 'agent-token', text: 'hi' }, hs.fetchImpl)).toEqual({
      status: 403,
      error: 'not_agent',
    })
    expect(await publish(row(), { agentToken: 'nope', text: 'hi' }, hs.fetchImpl)).toEqual({
      status: 401,
      error: 'unauthorised',
    })
  })

  it('rejects a publish token that is no longer the owner', async () => {
    const { fetchImpl } = homeserver((path, init) => {
      if (path.endsWith('/account/whoami') && authOf(init) === 'Bearer owner-token')
        return json({}, 401)
      return null
    })
    expect(await publish(row(), { agentToken: 'agent-token', text: 'hi' }, fetchImpl)).toEqual({
      status: 403,
      error: 'publish_unavailable',
    })
  })

  it('sends au.heard.post as the owner and includes via by default', async () => {
    const { fetchImpl, calls } = homeserver()
    const out = await publish(row(), { agentToken: 'agent-token', text: '  morning  ' }, fetchImpl)
    expect(out).toEqual({
      status: 200,
      result: {
        eventId: '$evt',
        roomId: ROOM,
        author: OWNER,
        via: { agentUserId: AGENT, displayName: 'Elon' },
      },
    })
    const sent = calls.find((c) => c.path.includes('/send/au.heard.post/'))
    expect(sent?.auth).toBe('Bearer owner-token')
    expect(sent?.body).toEqual({
      disclosure: { assistant: true, automated: true },
      body: 'morning',
      version: 1,
      via: { agentUserId: AGENT, displayName: 'Elon' },
    })
  })

  it('omits via when asked, and uploads image bytes with the owner token', async () => {
    const { fetchImpl, calls } = homeserver()
    const out = await publish(
      row(),
      {
        agentToken: 'agent-token',
        text: '',
        viaAgent: false,
        images: [{ base64: PNG.toString('base64') }],
      },
      fetchImpl,
    )
    expect(out.status).toBe(200)
    if (out.status !== 200) return
    expect(out.result.via).toBeUndefined()
    const upload = calls.find((c) => c.path.includes('/media/v3/upload'))
    expect(upload?.auth).toBe('Bearer owner-token')
    const sent = calls.find((c) => c.path.includes('/send/'))
    expect(sent?.body).toMatchObject({
      body: '',
      version: 1,
      images: [{ url: 'mxc://localhost/pic', info: { mimetype: 'image/png', w: 1, h: 1 } }],
    })
    expect(sent?.body).not.toHaveProperty('via')
  })

  it('passes an already-uploaded mxc through without fetching it', async () => {
    const { fetchImpl, calls } = homeserver()
    const out = await publish(
      row(),
      {
        agentToken: 'agent-token',
        text: 'look',
        viaAgent: false,
        images: [{ mxc: 'mxc://localhost/already', mimetype: 'image/png' }],
      },
      fetchImpl,
    )
    expect(out.status).toBe(200)
    expect(calls.some((c) => c.path.includes('/upload'))).toBe(false)
    const sent = calls.find((c) => c.path.includes('/send/'))
    expect(sent?.body).toMatchObject({
      images: [{ url: 'mxc://localhost/already', info: { mimetype: 'image/png' } }],
    })
  })

  it('uses the public profile room when the audience is everyone', async () => {
    const pub = encodeURIComponent('!public:localhost')
    const { fetchImpl, calls } = homeserver((path) => {
      if (path.endsWith('/account_data/au.heard.public_profile_room'))
        return json({ room_id: '!public:localhost' })
      if (path.includes(pub) && path.includes('/state/au.heard.group')) {
        return json({ kind: 'profile', version: 1, audience: 'everyone', allowAgents: true })
      }
      if (path.includes(pub) && path.includes('/state/m.room.power_levels')) {
        return json({ users: { [OWNER]: 100 } })
      }
      if (path.includes('/send/')) return json({ event_id: '$pub' })
      return null
    })
    const out = await publish(
      row(),
      { agentToken: 'agent-token', text: 'public', audience: 'everyone', viaAgent: false },
      fetchImpl,
    )
    expect(out).toMatchObject({
      status: 200,
      result: { roomId: '!public:localhost', eventId: '$pub' },
    })
    expect(calls.some((c) => c.path.includes('au.heard.public_profile_room'))).toBe(true)
  })

  it.each([OWNER, '@other:localhost'])(
    'checks creator %s even with implicit v12 power',
    async (sender) => {
      const { fetchImpl, calls } = homeserver((path) => {
        if (path.endsWith('/state/m.room.create/?format=event'))
          return json({
            type: 'm.room.create',
            state_key: '',
            sender,
            content: { room_version: '12' },
          })
        if (path.includes('/state/m.room.power_levels'))
          return json({ users: sender === OWNER ? {} : { [OWNER]: 100 } })
        return null
      })
      const result = await publish(row(), { agentToken: 'agent-token', text: 'hello' }, fetchImpl)
      expect(result.status).toBe(sender === OWNER ? 200 : 404)
      expect(calls.some((c) => c.path.includes('/send/'))).toBe(sender === OWNER)
    },
  )

  it('finds the profile room from joined rooms when account data is missing', async () => {
    const other = encodeURIComponent('!other:localhost')
    const { fetchImpl } = homeserver((path) => {
      if (path.includes('/account_data/') || path.includes('/directory/room/')) return json({}, 404)
      if (path.endsWith('/joined_rooms')) return json({ joined_rooms: ['!other:localhost', ROOM] })
      if (path.includes(other) && path.includes('/state/au.heard.group')) {
        return json({ kind: 'shared', version: 1 })
      }
      return null
    })
    const out = await publish(
      row(),
      { agentToken: 'agent-token', text: 'hi', viaAgent: false },
      fetchImpl,
    )
    expect(out).toMatchObject({ status: 200, result: { roomId: ROOM } })
  })

  it('returns 404 when the owner has no matching profile room', async () => {
    const { fetchImpl } = homeserver((path) => {
      if (path.includes('/account_data/') || path.includes('/directory/room/')) return json({}, 404)
      if (path.endsWith('/joined_rooms')) return json({ joined_rooms: [] })
      return null
    })
    expect(await publish(row(), { agentToken: 'agent-token', text: 'hi' }, fetchImpl)).toEqual({
      status: 404,
      error: 'no_profile_room',
    })
  })
})

it.each(['verified', 'mismatch', 'wrong event', 'unavailable', 'redacted', 'edited'])(
  'checks only the just-published owner profile event (%s)',
  async (scenario) => {
    let content: Record<string, unknown> = {}
    const hs = homeserver((path, init) => {
      if (path.includes('/send/')) content = JSON.parse(String(init?.body))
      if (!path.includes('/event/')) return null
      if (scenario === 'unavailable') throw Error('private upstream failure')
      return json({
        room_id: ROOM,
        event_id: scenario === 'wrong event' ? '$wrong' : '$evt',
        sender: OWNER,
        type: 'au.heard.post',
        unsigned:
          scenario === 'redacted'
            ? { redacted_because: {} }
            : scenario === 'edited'
              ? { 'm.relations': { 'm.replace': {} } }
              : {},
        content: scenario === 'mismatch' ? { ...content, body: 'Heading\n\ntext' } : content,
      })
    })
    const out = await publish(
      row(),
      {
        agentToken: 'agent-token',
        text: '# Heading\n\ntext',
        verify: true,
        viaAgent: false,
        images: [{ mxc: 'mxc://localhost/image' }],
      },
      hs.fetchImpl,
    )
    expect(hs.calls.filter((c) => c.path.includes('/send/'))).toHaveLength(1)
    expect(
      hs.calls
        .filter((c) => c.path.includes('/event/'))
        .map((c) => [decodeURIComponent(c.path), c.auth]),
    ).toEqual([['/_matrix/client/v3/rooms/' + ROOM + '/event/$evt', 'Bearer owner-token']])
    expect(out).toEqual({
      status: 200,
      result: {
        eventId: '$evt',
        roomId: ROOM,
        author: OWNER,
        profileCheck: scenario === 'verified' || scenario === 'mismatch' ? scenario : 'unverified',
      },
    })
  },
)

describe('private Hermes profile posts', () => {
  const direct = '@ai.hm_0123456789abcdef0123:localhost'
  const grant = {
    matrix_user_id: direct,
    owner_user_id: OWNER,
    personaRevision: 'current',
    owner_publish_token_ciphertext: 'cipher',
    can_post_as_owner: true,
    permissions: {},
    herd_image_ids: [],
    owner_herd_ids: [],
    can_update_owner_profile: false,
    can_post_in_any_herd: false,
  }
  function fixture(audience: 'connections' | 'everyone', reverse = false) {
    const room = audience === 'connections' ? ROOM : '!public:localhost'
    let sent: Record<string, unknown> = {}
    let uploads = 0
    const hs = homeserver((path, init) => {
      if (path.endsWith('/whoami') && authOf(init) === 'Bearer direct')
        return json({ user_id: direct })
      if (path.endsWith('/account_data/au.heard.public_profile_room'))
        return json({ room_id: '!public:localhost' })
      if (path.includes('/state/au.heard.group'))
        return json({
          kind: 'profile',
          audience: decodeURIComponent(path).includes('!public:') ? 'everyone' : 'connections',
        })
      if (path.includes('/media/v3/upload'))
        return json({ content_uri: 'mxc://localhost/' + ++uploads })
      if (path.includes('/send/au.heard.post/')) {
        sent = JSON.parse(String(init?.body))
        return json({ event_id: '$saved' })
      }
      if (decodeURIComponent(path).endsWith('/event/$saved')) {
        if (reverse) (sent.images as unknown[]).reverse()
        return json({
          room_id: room,
          event_id: '$saved',
          sender: OWNER,
          type: 'au.heard.post',
          content: sent,
        })
      }
      return null
    })
    const service: PublishDeps = { ...deps(null, hs.fetchImpl), hermesArtwork: async () => grant }
    return { service, room, calls: hs.calls }
  }
  const draft = {
    agentToken: 'direct',
    text: '# Test\n\nOne  \nTwo',
    images: [
      { base64: PNG.toString('base64') },
      { mxc: 'mxc://localhost/b' },
      { base64: PNG.toString('base64') },
    ],
    sensitive: true,
  }
  it.each(['everyone', 'connections'] as const)(
    'checks the exact %s event and carousel in order',
    async (audience) => {
      const { service, room, calls } = fixture(audience)
      const result = await publishAsOwner(service, { ...draft, audience, viaAgent: false })
      expect(result).toMatchObject({
        status: 200,
        result: {
          eventId: '$saved',
          roomId: room,
          author: OWNER,
          profileCheck: 'verified',
          via: { agentUserId: direct },
        },
      })
      const writes = calls.filter((c) => c.path.includes('/send/'))
      expect(writes).toHaveLength(1)
      expect(writes[0]?.path).toContain(encodeURIComponent(room))
      expect(writes[0]).toMatchObject({
        auth: 'Bearer owner-token',
        body: {
          body: draft.text,
          sensitive: true,
          images: [
            { url: 'mxc://localhost/1' },
            { url: 'mxc://localhost/b' },
            { url: 'mxc://localhost/2' },
          ],
        },
      })
      expect(calls.filter((c) => c.path.includes('/event/'))).toHaveLength(1)
    },
  )
  it('denies a herd-only connector before reading profile state or uploading files', async () => {
    const { service, calls } = fixture('everyone')
    service.hermesArtwork = async () => ({
      ...grant,
      can_post_as_owner: false,
      owner_herd_ids: ['!local:test'],
      permissions: { publish: ['!local:test'] },
    })
    expect(await publishAsOwner(service, { ...draft, audience: 'everyone' })).toEqual({
      status: 403,
      error: 'grant_off',
    })
    expect(calls.map((c) => c.path)).toEqual(['/_matrix/client/v3/account/whoami'])
  })
  it('retains one receipt if the saved image order differs', async () => {
    const { service, calls } = fixture('connections', true)
    expect(await publishAsOwner(service, draft)).toMatchObject({
      status: 200,
      result: { eventId: '$saved', profileCheck: 'mismatch' },
    })
    expect(calls.filter((c) => c.path.includes('/send/'))).toHaveLength(1)
  })
  it('checks the current private grant again after uploads and never falls back to a profile for a denied community', async () => {
    for (const changed of [
      null,
      { ...grant, can_post_as_owner: false },
      { ...grant, personaRevision: 'replaced' },
      { ...grant, owner_user_id: '@other:test' },
    ]) {
      const { service, calls } = fixture('connections')
      let initial = true
      service.hermesArtwork = async () => {
        if (initial) {
          initial = false
          return grant
        }
        return changed
      }
      expect(await publishAsOwner(service, draft)).toMatchObject({
        status: 403,
        error: 'grant_off',
      })
      expect(calls.filter((c) => c.path.includes('/upload'))).toHaveLength(2)
      expect(calls.some((c) => c.path.includes('/send/'))).toBe(false)
    }
    const { service, calls } = fixture('connections')
    expect(await publishAsOwner(service, { ...draft, herdId: '!x:test' })).toMatchObject({
      status: 403,
      error: 'grant_off',
    })
    expect(calls.some((c) => c.path.includes('/upload'))).toBe(false)
  })
})
