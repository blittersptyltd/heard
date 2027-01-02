import { describe, expect, it, vi } from 'vitest'
import {
  agentAction,
  agentUsername,
  createAgent,
  setPostAsOwner,
  type AgentDeps,
  type AgentRow,
} from './agents'

function fakeDeps(rows: AgentRow[] = []): AgentDeps & {
  rows: AgentRow[]
  logins: string[]
  loggedOut: string[]
  deviceLogouts: string[]
} {
  const logins: string[] = []
  const loggedOut: string[] = []
  const deviceLogouts: string[] = []
  return {
    rows,
    logins,
    loggedOut,
    deviceLogouts,
    register: vi.fn(async (username: string) => ({
      ok: true as const,
      userId: `@${username}:localhost`,
    })),
    login: vi.fn(async (username: string) => {
      logins.push(username)
      return { accessToken: `tok-${logins.length}`, deviceId: `dev-${logins.length}` }
    }),
    logoutAll: vi.fn(async (token: string) => {
      loggedOut.push(token)
    }),
    logout: vi.fn(async (token: string) => {
      deviceLogouts.push(token)
    }),
    whoami: vi.fn(async (token: string) => {
      if (token === 'owner-token') return '@brad:localhost'
      if (token === 'mallory-token') return '@mallory:localhost'
      return null
    }),
    setDisplayName: vi.fn(async () => undefined),
    encrypt: (p) => `enc(${p})`,
    decrypt: (s) => s.slice(4, -1),
    insert: async (row) => {
      rows.push(row)
    },
    get: async (id) => rows.find((r) => r.matrix_user_id === id) ?? null,
    listByOwner: async (owner) => rows.filter((r) => r.owner_user_id === owner),
    update: async (id, patch) => {
      const row = rows.find((r) => r.matrix_user_id === id)
      if (row) Object.assign(row, patch)
    },
    serverName: 'localhost',
    now: () => new Date('2026-09-19T00:00:00Z'),
  }
}

describe('agents', () => {
  it('namespaces agent usernames under the owner', () => {
    expect(agentUsername('@brad:heard.au', 'jarvis')).toBe('agent.brad.jarvis')
  })

  it('creates an agent, stores an encrypted password, returns the token once', async () => {
    const deps = fakeDeps()
    const out = await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'jarvis',
      displayName: 'Jarvis',
      runtimeLabel: 'Mac Studio',
    })
    expect(out.status).toBe(201)
    if (out.status !== 201) return
    expect(out.agent.userId).toBe('@agent.brad.jarvis:localhost')
    expect(out.accessToken).toBe('tok-1')
    expect(deps.rows[0]?.password_ciphertext.startsWith('enc(')).toBe(true)
    expect(deps.rows[0]?.password_ciphertext.length).toBeGreaterThan(30)
    expect(deps.setDisplayName).toHaveBeenCalledWith(
      'tok-1',
      '@agent.brad.jarvis:localhost',
      'Jarvis (agent)',
    )
  })

  it('rejects a bad slug before touching the homeserver', async () => {
    const deps = fakeDeps()
    expect(
      await createAgent(deps, {
        ownerUserId: '@brad:localhost',
        slug: 'Bad Slug!',
        displayName: 'x',
        runtimeLabel: '',
      }),
    ).toEqual({ status: 400, error: 'invalid_input' })
    expect(deps.register).not.toHaveBeenCalled()
  })

  it('only the owner can revoke, and revoking ends every session', async () => {
    const deps = fakeDeps()
    await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'jarvis',
      displayName: 'Jarvis',
      runtimeLabel: '',
    })
    expect(
      await agentAction(deps, {
        actorUserId: '@mallory:localhost',
        agentUserId: '@agent.brad.jarvis:localhost',
        action: 'revoke',
      }),
    ).toEqual({ status: 403, error: 'not_owner' })
    const out = await agentAction(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: '@agent.brad.jarvis:localhost',
      action: 'revoke',
    })
    expect(out.status).toBe(200)
    expect(deps.loggedOut).toContain('tok-2')
    expect(deps.rows[0]?.revoked_at).not.toBeNull()
    expect(
      await agentAction(deps, {
        actorUserId: '@brad:localhost',
        agentUserId: '@agent.brad.jarvis:localhost',
        action: 'rotate',
      }),
    ).toEqual({ status: 409, error: 'revoked' })
  })

  it('rotating ends old sessions and returns exactly one new token', async () => {
    const deps = fakeDeps()
    await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'jarvis',
      displayName: 'Jarvis',
      runtimeLabel: '',
    })
    const out = await agentAction(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: '@agent.brad.jarvis:localhost',
      action: 'rotate',
    })
    expect(out.status).toBe(200)
    if (out.status !== 200) return
    expect(deps.loggedOut).toContain('tok-2')
    expect(out.accessToken).toBe('tok-3')
  })

  it('lets the owner store an encrypted publish token, and only logs out a dedicated device', async () => {
    const deps = fakeDeps()
    await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'elon',
      displayName: 'Elon',
      runtimeLabel: '',
    })
    const id = '@agent.brad.elon:localhost'
    expect(
      await setPostAsOwner(deps, {
        actorUserId: '@mallory:localhost',
        agentUserId: id,
        enabled: true,
        accessToken: 'owner-token',
        dedicated: true,
      }),
    ).toEqual({ status: 403, error: 'not_owner' })
    expect(
      await setPostAsOwner(deps, {
        actorUserId: '@brad:localhost',
        agentUserId: id,
        enabled: true,
        accessToken: 'mallory-token',
        dedicated: true,
      }),
    ).toEqual({ status: 400, error: 'invalid_token' })

    const on = await setPostAsOwner(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: id,
      enabled: true,
      accessToken: 'owner-token',
      deviceId: 'PUBLISH',
      dedicated: true,
    })
    expect(on.status).toBe(200)
    if (on.status !== 200) return
    expect(on.agent.canPostAsOwner).toBe(true)
    expect(on.agent.postAsOwnerUsesSession).toBe(false)
    expect(deps.rows[0]?.owner_publish_token_ciphertext).toBe('enc(owner-token)')
    expect(deps.rows[0]?.owner_publish_device_id).toBe('PUBLISH')
    expect(deps.rows[0]?.password_ciphertext).not.toContain('owner-token')

    const off = await setPostAsOwner(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: id,
      enabled: false,
    })
    expect(off.status).toBe(200)
    expect(deps.deviceLogouts).toEqual(['owner-token'])
    expect(deps.rows[0]?.can_post_as_owner).toBe(false)
    expect(deps.rows[0]?.owner_publish_token_ciphertext).toBeNull()
  })

  it('does not log out the owner session when the publish token is not a dedicated device', async () => {
    const deps = fakeDeps()
    await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'elon',
      displayName: 'Elon',
      runtimeLabel: '',
    })
    const id = '@agent.brad.elon:localhost'
    await setPostAsOwner(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: id,
      enabled: true,
      accessToken: 'owner-token',
      deviceId: 'BROWSER',
      dedicated: false,
    })
    expect(deps.rows[0]?.owner_publish_dedicated).toBe(false)
    const off = await setPostAsOwner(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: id,
      enabled: false,
    })
    expect(off.status).toBe(200)
    if (off.status !== 200) return
    expect(off.agent.postAsOwnerUsesSession).toBe(false)
    expect(deps.deviceLogouts).toEqual([])
  })

  it('revoking an agent clears a dedicated publish token', async () => {
    const deps = fakeDeps()
    await createAgent(deps, {
      ownerUserId: '@brad:localhost',
      slug: 'elon',
      displayName: 'Elon',
      runtimeLabel: '',
    })
    const row = deps.rows[0]
    if (!row) throw new Error('missing agent')
    row.can_post_as_owner = true
    row.owner_publish_token_ciphertext = 'enc(publish-tok)'
    row.owner_publish_device_id = 'PUBLISH'
    row.owner_publish_dedicated = true
    const out = await agentAction(deps, {
      actorUserId: '@brad:localhost',
      agentUserId: row.matrix_user_id,
      action: 'revoke',
    })
    expect(out.status).toBe(200)
    if (out.status !== 200) return
    expect(out.agent.canPostAsOwner).toBe(false)
    expect(deps.deviceLogouts).toContain('publish-tok')
    expect(row.owner_publish_token_ciphertext).toBeNull()
    expect(row.revoked_at).not.toBeNull()
  })
})

it('keeps community and profile grants independent and clears them when the agent is revoked', async () => {
  const deps = fakeDeps()
  const created = await createAgent(deps, {
    ownerUserId: '@brad:localhost',
    slug: 'helper',
    displayName: 'Helper',
    runtimeLabel: '',
  })
  if (created.status !== 201) throw new Error('fixture')
  const input = { actorUserId: '@brad:localhost', agentUserId: created.agent.userId }
  expect(
    (
      await setPostAsOwner(deps, {
        ...input,
        enabled: false,
        ownerHerdIds: ['!herd:localhost', '!' + 'a'.repeat(43)],
        canUpdateOwnerProfile: true,
        accessToken: 'owner-token',
        dedicated: true,
      })
    ).status,
  ).toBe(200)
  expect(deps.rows[0]).toMatchObject({
    can_post_as_owner: false,
    owner_herd_ids: ['!herd:localhost', '!' + 'a'.repeat(43)],
    can_update_owner_profile: true,
  })
  await setPostAsOwner(deps, { ...input, enabled: true })
  await setPostAsOwner(deps, { ...input, enabled: false })
  expect(deps.deviceLogouts).toEqual([])
  expect(deps.rows[0]?.owner_publish_token_ciphertext).toBe('enc(owner-token)')
  expect(
    (await setPostAsOwner(deps, { ...input, actorUserId: '@mallory:localhost', enabled: true }))
      .status,
  ).toBe(403)
  await agentAction(deps, { ...input, action: 'revoke' })
  expect(deps.rows[0]).toMatchObject({
    owner_herd_ids: [],
    can_update_owner_profile: false,
    owner_publish_token_ciphertext: null,
  })
})

it('does not invalidate existing delegated credentials if saving new permissions fails', async () => {
  const deps = fakeDeps()
  const created = await createAgent(deps, {
    ownerUserId: '@brad:localhost',
    slug: 'helper',
    displayName: 'Helper',
    runtimeLabel: '',
  })
  if (created.status !== 201) throw new Error('fixture')
  const input = { actorUserId: '@brad:localhost', agentUserId: created.agent.userId }
  await setPostAsOwner(deps, {
    ...input,
    enabled: true,
    accessToken: 'owner-token',
    dedicated: true,
  })
  deps.update = async () => {
    throw new Error('database unavailable')
  }
  await expect(setPostAsOwner(deps, { ...input, enabled: false })).rejects.toThrow(
    'database unavailable',
  )
  expect(deps.deviceLogouts).toEqual([])
})

it('keeps an any-community-only grant, preserves it for older clients and revokes it independently', async () => {
  const deps = fakeDeps()
  const created = await createAgent(deps, {
    ownerUserId: '@brad:localhost',
    slug: 'helper',
    displayName: 'Helper',
    runtimeLabel: '',
  })
  if (created.status !== 201) throw new Error('fixture')
  expect(created.agent.canPostInAnyHerd).toBe(false)
  const input = {
    actorUserId: '@brad:localhost',
    agentUserId: created.agent.userId,
    enabled: false,
  }
  expect(
    (
      await setPostAsOwner(deps, {
        ...input,
        canPostInAnyHerd: true,
        accessToken: 'owner-token',
        dedicated: true,
      })
    ).status,
  ).toBe(200)
  await setPostAsOwner(deps, input)
  expect(deps.rows[0]).toMatchObject({
    can_post_in_any_herd: true,
    can_post_as_owner: false,
    can_update_owner_profile: false,
    owner_herd_ids: [],
    owner_publish_token_ciphertext: 'enc(owner-token)',
  })
  expect(deps.deviceLogouts).toEqual([])
  await setPostAsOwner(deps, { ...input, canPostInAnyHerd: false })
  expect(deps.rows[0]).toMatchObject({
    can_post_in_any_herd: false,
    owner_publish_token_ciphertext: null,
  })
  await setPostAsOwner(deps, { ...input, canPostInAnyHerd: true, accessToken: 'owner-token' })
  await agentAction(deps, { ...input, action: 'revoke' })
  expect(deps.rows[0]?.can_post_in_any_herd).toBe(false)
})

it('keeps image-only credentials until the last grant is removed', async () => {
  const deps = fakeDeps()
  const created = await createAgent(deps, {
    ownerUserId: '@brad:localhost',
    slug: 'helper',
    displayName: 'Helper',
    runtimeLabel: '',
  })
  if (created.status !== 201) throw new Error('fixture')
  expect(created.agent.herdImageIds).toEqual([])
  const input = {
    actorUserId: '@brad:localhost',
    agentUserId: created.agent.userId,
    enabled: false,
  }
  expect(
    await setPostAsOwner(deps, {
      ...input,
      herdImageIds: ['!art:localhost'],
      accessToken: 'owner-token',
      dedicated: true,
    }),
  ).toMatchObject({
    status: 200,
    agent: {
      herdImageIds: ['!art:localhost'],
      canPostAsOwner: false,
      canUpdateOwnerProfile: false,
    },
  })
  await setPostAsOwner(deps, input)
  expect(deps.deviceLogouts).toEqual([])
  await setPostAsOwner(deps, { ...input, herdImageIds: [] })
  expect(deps.deviceLogouts).toEqual(['owner-token'])
  expect(deps.rows[0]?.herd_image_ids).toEqual([])
})
