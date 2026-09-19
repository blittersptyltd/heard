import { describe, expect, it, vi } from 'vitest'
import { agentAction, agentUsername, createAgent, type AgentDeps, type AgentRow } from './agents'

function fakeDeps(
  rows: AgentRow[] = [],
): AgentDeps & { rows: AgentRow[]; logins: string[]; loggedOut: string[] } {
  const logins: string[] = []
  const loggedOut: string[] = []
  return {
    rows,
    logins,
    loggedOut,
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
})
