import { describe, expect, it, vi } from 'vitest'
import { SIGNUP_RATE_LIMIT, hashIp, signup, type SignupDeps } from './signup'

function fakeDeps(overrides: Partial<SignupDeps> = {}): SignupDeps {
  return {
    countRecentAttempts: vi.fn(async () => 0),
    recordAttempt: vi.fn(async () => undefined),
    inviteIsValid: vi.fn(async () => true),
    consumeInvite: vi.fn(async () => true),
    register: vi.fn(async (username: string) => ({
      ok: true as const,
      userId: `@${username}:localhost`,
    })),
    now: () => new Date('2026-09-19T00:00:00Z'),
    ...overrides,
  }
}

const input = {
  inviteCode: 'heard-dev-invite',
  username: 'carol',
  password: 'correct horse battery',
  ipHash: 'h',
}

describe('signup', () => {
  it('registers and consumes the invite on the happy path', async () => {
    const deps = fakeDeps()
    const out = await signup(deps, input)
    expect(out).toEqual({ status: 201, userId: '@carol:localhost' })
    expect(deps.consumeInvite).toHaveBeenCalledWith('heard-dev-invite', '@carol:localhost')
  })

  it('rate limits before touching invites or the homeserver', async () => {
    const deps = fakeDeps({ countRecentAttempts: vi.fn(async () => SIGNUP_RATE_LIMIT.max) })
    const out = await signup(deps, input)
    expect(out).toEqual({ status: 429, error: 'rate_limited' })
    expect(deps.inviteIsValid).not.toHaveBeenCalled()
    expect(deps.register).not.toHaveBeenCalled()
  })

  it('rejects an invalid invite without registering', async () => {
    const deps = fakeDeps({ inviteIsValid: vi.fn(async () => false) })
    const out = await signup(deps, input)
    expect(out).toEqual({ status: 403, error: 'invalid_invite' })
    expect(deps.register).not.toHaveBeenCalled()
  })

  it('does not burn an invite when the homeserver fails', async () => {
    const deps = fakeDeps({
      register: vi.fn(async () => ({ ok: false as const, reason: 'homeserver_error' as const })),
    })
    const out = await signup(deps, input)
    expect(out).toEqual({ status: 502, error: 'homeserver_error' })
    expect(deps.consumeInvite).not.toHaveBeenCalled()
  })

  it('reports a taken username and nothing more', async () => {
    const deps = fakeDeps({
      register: vi.fn(async () => ({ ok: false as const, reason: 'username_taken' as const })),
    })
    const out = await signup(deps, input)
    expect(out).toEqual({ status: 409, error: 'username_taken' })
    expect(deps.consumeInvite).not.toHaveBeenCalled()
  })

  it('hashes ips with the salt', () => {
    expect(hashIp('1.2.3.4', 'salt')).not.toContain('1.2.3.4')
    expect(hashIp('1.2.3.4', 'salt')).toBe(hashIp('1.2.3.4', 'salt'))
    expect(hashIp('1.2.3.4', 'salt')).not.toBe(hashIp('1.2.3.4', 'other'))
  })
})
