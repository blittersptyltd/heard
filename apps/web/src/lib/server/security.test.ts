import { beforeEach, expect, it, vi } from 'vitest'
import { securityAction, startOperatorRecovery, type SecurityDeps } from './security'
import { securityHash, totpCode } from './security-crypto'
import type { SecurityAccount, SecurityChallenge } from './security-store'
const USER = '@alice:heardme.app'
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
let account: SecurityAccount
let rows: Map<string, SecurityChallenge>
let deps: SecurityDeps
beforeEach(() => {
  account = {
    user_id: USER,
    version: 0,
    email: 'alice@example.com',
    phone: '+61400000000',
    totp_secret: null,
    totp_last_step: -1,
    sms_enabled: false,
    backup_hashes: [],
  }
  rows = new Map()
  deps = {
    hashKey: 'test-key',
    serverName: 'heardme.app',
    now: () => 1_700_000_000_000,
    encrypt: (v) => `encrypted:${v}`,
    decrypt: (v) => v.replace(/^encrypted:/, ''),
    login: vi.fn(async () => ({ user_id: USER, device_id: 'temporary', access_token: 'token' })),
    logout: vi.fn(async () => {}),
    auditRecovery: vi.fn(async () => {}),
    resetPassword: vi.fn(async () => {}),
    send: vi.fn(async () => {}),
    store: {
      account: vi.fn(async () => account),
      challenge: vi.fn(async (id) => rows.get(id) ?? null),
      createChallenge: vi.fn(async (c) => {
        rows.set(c.id, { ...c, used_at: null, attempts: 0 })
      }),
      invalidate: vi.fn(async (id) => {
        rows.get(id)!.used_at = new Date(deps.now()).toISOString()
      }),
      rate: vi.fn(async () => true),
      authorize: vi.fn(async () => true),
    },
  }
})
it('requires MFA before issuing a usable session and checks password without reusing a device', async () => {
  account.totp_secret = `encrypted:${SECRET}`
  await expect(
    securityAction(
      deps,
      { action: 'login', username: 'alice', password: 'password', deviceId: 'existing' },
      'ip',
    ),
  ).rejects.toMatchObject({ status: 401, methods: ['totp'] })
  expect(deps.login).toHaveBeenCalledExactlyOnceWith(USER, 'password')
  expect(deps.logout).toHaveBeenCalledExactlyOnceWith('token')
  expect(deps.store.authorize).not.toHaveBeenCalled()
})
it('does not issue a session when atomic authorization rejects a replay', async () => {
  account.totp_secret = `encrypted:${SECRET}`
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  await expect(
    securityAction(
      deps,
      {
        action: 'login',
        username: 'alice',
        password: 'password',
        factor: { type: 'totp', code: totpCode(SECRET, Math.floor(deps.now() / 30000)) },
      },
      'ip',
    ),
  ).rejects.toMatchObject({ status: 400 })
  expect(deps.login).toHaveBeenCalledTimes(1)
  expect(deps.logout).toHaveBeenCalledTimes(1)
})
it('returns the real requested device session only after factor consumption', async () => {
  account.sms_enabled = true
  await securityAction(
    deps,
    {
      action: 'login',
      username: 'alice',
      password: 'password',
      deviceId: 'existing',
      factor: { type: 'backup', code: 'aa-bb' },
    },
    'ip',
  )
  expect(deps.store.authorize).toHaveBeenCalledWith(
    account,
    { backup_hash: securityHash(deps.hashKey, `backup:${USER}`, 'aabb') },
    true,
    null,
    null,
    {},
  )
  expect(deps.login).toHaveBeenLastCalledWith(USER, 'password', 'existing')
})
it('never sends reset codes to an unverified supplied email and keeps the same response shape', async () => {
  const result = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: 'attacker@example.com' },
    'ip',
  )
  expect(result).toMatchObject({
    challengeId: expect.any(String),
    message: expect.stringContaining('If these details match'),
  })
  expect(deps.send).not.toHaveBeenCalled()
})
it('stores only a challenge-bound code hash and invalidates failed deliveries', async () => {
  vi.mocked(deps.send).mockRejectedValue(new Error('provider failed'))
  await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  const row = [...rows.values()][0]!
  const code = vi.mocked(deps.send).mock.calls[0]![2]
  expect(row.code_hash).toBe(securityHash(deps.hashKey, row.id, code))
  expect(row.code_hash).not.toBe(code)
  expect(row.used_at).not.toBeNull()
})
it('reset cannot bypass existing MFA and never changes a password after proof rejection', async () => {
  account.sms_enabled = true
  const result = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  await expect(
    securityAction(
      deps,
      {
        action: 'reset.finish',
        challengeId: result.challengeId,
        code: '12345678',
        newPassword: 'new long password',
      },
      'ip',
    ),
  ).rejects.toMatchObject({ status: 400 })
  expect(deps.store.authorize).toHaveBeenCalledWith(
    account,
    {},
    true,
    expect.any(Object),
    expect.any(String),
    { password_reset: true },
  )
  expect(deps.resetPassword).not.toHaveBeenCalled()
})
it('rejects expired, consumed and stale challenges before attempting reset', async () => {
  const result = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  const row = rows.get(result.challengeId as string)!
  for (const patch of [
    { expires_at: new Date(0).toISOString() },
    { used_at: 'used' },
    { version: 5 },
    { attempts: 5 },
  ]) {
    const old = { ...row }
    Object.assign(row, patch)
    await expect(
      securityAction(
        deps,
        {
          action: 'reset.finish',
          challengeId: row.id,
          code: '12345678',
          newPassword: 'new long password',
        },
        'ip',
      ),
    ).rejects.toMatchObject({ status: 400 })
    Object.assign(row, old)
  }
  expect(deps.resetPassword).not.toHaveBeenCalled()
})
it('binds enrollment to the signed-in user and requires fresh password authentication', async () => {
  await expect(
    securityAction(
      deps,
      { action: 'email.start', email: 'new@example.com', password: 'password' },
      'ip',
    ),
  ).rejects.toMatchObject({ status: 401 })
  vi.mocked(deps.login).mockRejectedValue(new Error('bad password'))
  await expect(
    securityAction(deps, { action: 'totp.start', password: 'bad' }, 'ip', USER),
  ).rejects.toThrow('bad password')
  expect(deps.store.createChallenge).not.toHaveBeenCalled()
})
it('fails closed when rate limits are exhausted', async () => {
  vi.mocked(deps.store.rate).mockResolvedValue(false)
  await expect(
    securityAction(deps, { action: 'login', username: 'alice', password: 'password' }, 'ip'),
  ).rejects.toMatchObject({ status: 429 })
  expect(deps.login).not.toHaveBeenCalled()
})

it('refuses assisted recovery when an email or any factor is already enrolled', async () => {
  for (const change of [
    { email: 'alice@example.com' },
    { phone: '+61400000000' },
    { totp_secret: 'encrypted' },
    { sms_enabled: true },
    { backup_hashes: ['hash'] },
  ]) {
    Object.assign(
      account,
      { email: null, phone: null, totp_secret: null, sms_enabled: false, backup_hashes: [] },
      change,
    )
    await expect(startOperatorRecovery(deps, USER, 'new@example.com', 'ip')).rejects.toMatchObject({
      status: 409,
    })
  }
  expect(deps.send).not.toHaveBeenCalled()
})

it('audits assisted recovery and binds the email only on successful code authorization', async () => {
  account.email = null
  account.phone = null
  const result = await startOperatorRecovery(deps, USER, 'alice@example.com', 'ip')
  expect(deps.auditRecovery).toHaveBeenCalledWith(USER)
  expect(account.email).toBeNull()
  expect(deps.store.authorize).not.toHaveBeenCalled()
  const code = vi.mocked(deps.send).mock.calls[0]![2]
  const input = {
    action: 'reset.finish',
    challengeId: result.challengeId,
    code,
    newPassword: 'new long password',
  }
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  await expect(securityAction(deps, input, 'ip')).rejects.toMatchObject({ status: 400 })
  expect(deps.resetPassword).not.toHaveBeenCalled()
  vi.mocked(deps.store.authorize).mockResolvedValue(true)
  await securityAction(deps, input, 'ip')
  expect(deps.store.authorize).toHaveBeenLastCalledWith(
    account,
    {},
    true,
    expect.any(Object),
    expect.any(String),
    { password_reset: true, email: 'alice@example.com' },
  )
  expect(deps.resetPassword).toHaveBeenCalledWith(USER, 'new long password')
})

it('does not send an assisted code when auditing fails, and invalidates failed delivery', async () => {
  account.email = null
  account.phone = null
  vi.mocked(deps.auditRecovery).mockRejectedValueOnce(new Error('audit failed'))
  await expect(startOperatorRecovery(deps, USER, 'alice@example.com', 'ip')).rejects.toThrow(
    'audit failed',
  )
  expect(deps.send).not.toHaveBeenCalled()
  vi.mocked(deps.send).mockRejectedValueOnce(new Error('delivery failed'))
  await expect(startOperatorRecovery(deps, USER, 'alice@example.com', 'ip')).rejects.toThrow(
    'delivery failed',
  )
  expect([...rows.values()][0]!.used_at).not.toBeNull()
})
