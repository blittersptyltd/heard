import { describe, expect, it, vi } from 'vitest'
import {
  INVITE_DEFAULT_DAYS,
  INVITE_DEFAULT_USES,
  INVITE_MAX_LIVE,
  createInvite,
  sendDirectInvite,
  type DirectInviteDeps,
  listInvites,
  type InviteDeps,
  type InviteRow,
} from './invites'

const NOW = new Date('2026-09-20T00:00:00Z')

function row(overrides: Partial<InviteRow> = {}): InviteRow {
  return {
    code: 'heard-00000000',
    created_by: '@brad:heardme.app',
    uses_left: 5,
    expires_at: '2026-10-20T00:00:00Z',
    created_at: '2026-09-20T00:00:00Z',
    ...overrides,
  }
}

function fakeDeps(rows: InviteRow[] = []): InviteDeps {
  return {
    listMine: vi.fn(async () => rows),
    insert: vi.fn(async () => undefined),
    remove: vi.fn(async () => true),
    makeCode: () => 'heard-abcdef12',
    now: () => NOW,
  }
}

describe('invites', () => {
  it('creates a code with the default uses and expiry', async () => {
    const deps = fakeDeps()
    const out = await createInvite(deps, '@brad:heardme.app')
    expect(out.status).toBe(201)
    if (out.status !== 201) return
    expect(out.invite.code).toBe('heard-abcdef12')
    expect(out.invite.uses_left).toBe(INVITE_DEFAULT_USES)
    expect(new Date(out.invite.expires_at!).getTime() - NOW.getTime()).toBe(
      INVITE_DEFAULT_DAYS * 24 * 60 * 60 * 1000,
    )
    expect(deps.insert).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'heard-abcdef12', created_by: '@brad:heardme.app' }),
    )
  })

  it('hides used-up and expired codes', async () => {
    const deps = fakeDeps([
      row({ code: 'live' }),
      row({ code: 'spent', uses_left: 0 }),
      row({ code: 'old', expires_at: '2026-09-01T00:00:00Z' }),
    ])
    expect((await listInvites(deps, '@brad:heardme.app')).map((r) => r.code)).toEqual(['live'])
  })

  it('refuses when the member already holds the maximum of live codes', async () => {
    const rows = Array.from({ length: INVITE_MAX_LIVE }, (_, i) => row({ code: `c${i}` }))
    const deps = fakeDeps(rows)
    expect(await createInvite(deps, '@brad:heardme.app')).toEqual({
      status: 429,
      error: 'too_many_invites',
    })
    expect(deps.insert).not.toHaveBeenCalled()
  })

  it('counts only live codes against the maximum', async () => {
    const rows = Array.from({ length: INVITE_MAX_LIVE }, (_, i) =>
      row({ code: `c${i}`, uses_left: 0 }),
    )
    const out = await createInvite(fakeDeps(rows), '@brad:heardme.app')
    expect(out.status).toBe(201)
  })
})

describe('email invitations', () => {
  const input = { email: ' friend@example.com ', requestId: '11111111-1111-4111-8111-111111111111' }
  function deps(rows: InviteRow[] = []): DirectInviteDeps {
    return {
      ...fakeDeps(rows),
      tokenFor: vi.fn(() => 'opaque-token'),
      prepareSms: vi.fn(),
      recordSent: vi.fn(),
      sendEmail: vi.fn(async () => undefined),
    }
  }
  it('emails a hidden single-use link without returning its token', async () => {
    const d = deps()
    expect(await sendDirectInvite(d, '@brad:heardme.app', input)).toEqual({
      status: 200,
      sent: true,
    })
    expect(d.tokenFor).toHaveBeenCalledWith(
      '@brad:heardme.app',
      'friend@example.com',
      input.requestId,
      'email',
    )
    expect(d.insert).toHaveBeenCalledWith(
      expect.objectContaining({ uses_left: 1, expires_at: '2026-09-27T00:00:00.000Z' }),
    )
    expect(d.sendEmail).toHaveBeenCalledWith(
      'friend@example.com',
      'opaque-token',
      '@brad:heardme.app',
    )
  })
  it('keeps a confirmed send successful if the receipt cannot be recorded', async () => {
    const d = deps()
    vi.mocked(d.recordSent).mockRejectedValueOnce(new Error('offline'))
    expect(await sendDirectInvite(d, 'me', input)).toEqual({
      status: 200,
      sent: true,
      unlisted: true,
    })
    expect(d.sendEmail).toHaveBeenCalledOnce()
  })
  it('rejects invalid addresses before any database or delivery operation', async () => {
    const d = deps()
    expect(await sendDirectInvite(d, 'me', { ...input, email: 'invalid' })).toEqual({
      status: 400,
      error: 'invalid_input',
    })
    expect(d.listMine).not.toHaveBeenCalled()
    expect(d.sendEmail).not.toHaveBeenCalled()
  })
  it('does not mint another token when retrying a failed email', async () => {
    const d = deps([row({ code: 'opaque-token' })])
    vi.mocked(d.sendEmail).mockRejectedValueOnce(new Error('timeout'))
    expect(await sendDirectInvite(d, 'me', input)).toEqual({
      status: 503,
      error: 'email_unavailable',
    })
    expect(d.recordSent).not.toHaveBeenCalled()
    expect(await sendDirectInvite(d, 'me', input)).toEqual({ status: 200, sent: true })
    expect(d.recordSent).toHaveBeenCalledOnce()
    expect(d.insert).not.toHaveBeenCalled()
    expect(d.sendEmail).toHaveBeenCalledTimes(2)
  })
  it('limits daily invitations even after earlier invitations were consumed or revoked', async () => {
    const d = deps(Array.from({ length: 20 }, (_, i) => row({ code: String(i), uses_left: 0 })))
    expect(await sendDirectInvite(d, 'me', input)).toEqual({
      status: 429,
      error: 'too_many_invites',
    })
    expect(d.insert).not.toHaveBeenCalled()
    expect(d.sendEmail).not.toHaveBeenCalled()
  })
  it('never resends a revoked or old invitation outside the provider deduplication window', async () => {
    for (const old of [
      row({ code: 'opaque-token', uses_left: 0 }),
      row({ code: 'opaque-token', created_at: '2026-09-18T00:00:00Z' }),
    ]) {
      const d = deps([old])
      expect(await sendDirectInvite(d, 'me', input)).toEqual({
        status: 409,
        error: 'invite_retry_expired',
      })
      expect(d.sendEmail).not.toHaveBeenCalled()
    }
  })
})
