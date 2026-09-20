import { describe, expect, it, vi } from 'vitest'
import {
  INVITE_DEFAULT_DAYS,
  INVITE_DEFAULT_USES,
  INVITE_MAX_LIVE,
  createInvite,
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
