import { beforeEach, expect, it, vi } from 'vitest'
import {
  beginOpenIdChallenge,
  completeOpenIdChallenge,
  securityAction,
  securitySummary,
  startOperatorRecovery,
  type SecurityDeps,
} from './security'
import { CONFIRMATION_MS, securityResponse } from './settings-confirmation'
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
    email_enabled: false,
    sms_enabled: false,
    backup_hashes: [],
  }
  rows = new Map()
  deps = {
    smsDelivery: vi.fn(async () => 'pending' as const),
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
      userForEmail: vi.fn(async (email) => (account.email === email ? account.user_id : null)),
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
  expect(deps.send).toHaveBeenCalledWith('email', account.email, code, row.id)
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

it.each([
  { totp_secret: null, sms_enabled: false, backup_hashes: [], expected: [] },
  {
    totp_secret: `encrypted:${SECRET}`,
    sms_enabled: false,
    backup_hashes: ['backup'],
    expected: ['totp', 'backup'],
  },
  { totp_secret: null, sms_enabled: true, backup_hashes: [], expected: ['sms'] },
])(
  'reveals only enrolled reset methods after consuming email proof: $expected',
  async ({ expected, ...settings }) => {
    Object.assign(account, settings)
    const started = await securityAction(
      deps,
      { action: 'reset.start', username: 'alice', email: account.email },
      'ip',
    )
    const original = rows.get(started.challengeId as string)!
    const code = vi.mocked(deps.send).mock.calls[0]![2]
    vi.mocked(deps.store.authorize).mockImplementationOnce(async () => {
      original.used_at = 'used'
      return true
    })
    const verified = await securityAction(
      deps,
      { action: 'reset.verify', challengeId: original.id, code },
      'ip',
    )
    expect(verified.methods).toEqual(expected)
    expect(deps.store.authorize).toHaveBeenCalledWith(
      account,
      {},
      false,
      original,
      securityHash(deps.hashKey, original.id, code),
      {},
    )
    const replacement = rows.get(verified.challengeId as string)!
    expect(replacement).toMatchObject({
      version: original.version,
      expires_at: original.expires_at,
      payload: original.payload,
      used_at: null,
    })
    expect(verified.code).not.toBe(code)
    expect((verified.code as string).length).toBeGreaterThanOrEqual(43)
    expect(replacement.code_hash).toBe(
      securityHash(deps.hashKey, replacement.id, verified.code as string),
    )
    expect(deps.resetPassword).not.toHaveBeenCalled()
    await expect(
      securityAction(deps, { action: 'reset.verify', challengeId: original.id, code }, 'ip'),
    ).rejects.toMatchObject({ status: 400 })
  },
)

it('reveals no MFA methods and creates no continuation for rejected email proof', async () => {
  account.totp_secret = `encrypted:${SECRET}`
  const started = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  const failure = securityAction(
    deps,
    { action: 'reset.verify', challengeId: started.challengeId, code: 'wrong-code' },
    'ip',
  )
  await expect(failure).rejects.toMatchObject({ status: 400, methods: undefined })
  expect(rows.size).toBe(1)
  expect(deps.resetPassword).not.toHaveBeenCalled()
})

it('retains assisted recovery binding across email verification without updating the account early', async () => {
  account.email = null
  account.phone = null
  const started = await startOperatorRecovery(deps, USER, 'alice@example.com', 'ip')
  const verified = await securityAction(
    deps,
    {
      action: 'reset.verify',
      challengeId: started.challengeId,
      code: vi.mocked(deps.send).mock.calls[0]![2],
    },
    'ip',
  )
  expect(account.email).toBeNull()
  await securityAction(
    deps,
    {
      action: 'reset.finish',
      challengeId: verified.challengeId,
      code: verified.code,
      newPassword: 'new long password',
    },
    'ip',
  )
  expect(deps.store.authorize).toHaveBeenLastCalledWith(
    account,
    {},
    true,
    expect.any(Object),
    expect.any(String),
    { password_reset: true, email: 'alice@example.com' },
  )
})

it('does not bypass MFA or account changes with an email-verified continuation', async () => {
  account.totp_secret = `encrypted:${SECRET}`
  const started = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  const verified = await securityAction(
    deps,
    {
      action: 'reset.verify',
      challengeId: started.challengeId,
      code: vi.mocked(deps.send).mock.calls[0]![2],
    },
    'ip',
  )
  const finish = {
    action: 'reset.finish',
    challengeId: verified.challengeId,
    code: verified.code,
    newPassword: 'new long password',
  }
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  await expect(securityAction(deps, finish, 'ip')).rejects.toMatchObject({ status: 400 })
  expect(deps.store.authorize).toHaveBeenLastCalledWith(
    account,
    {},
    true,
    expect.any(Object),
    expect.any(String),
    { password_reset: true },
  )
  vi.mocked(deps.store.authorize).mockClear()
  account.version++
  await expect(securityAction(deps, finish, 'ip')).rejects.toMatchObject({ status: 400 })
  expect(deps.store.authorize).not.toHaveBeenCalled()
  expect(deps.resetPassword).not.toHaveBeenCalled()
})

it.each(['alice', '@ALICE:heardme.app', '  Alice@Example.com  '])(
  'logs in with %s using the canonical account and rate limit',
  async (identifier) => {
    const result = await securityAction(
      deps,
      { action: 'login', username: identifier, password: 'password', deviceId: 'existing' },
      'ip',
    )
    expect(result.session).toMatchObject({ user_id: USER })
    expect(deps.login).toHaveBeenCalledExactlyOnceWith(USER, 'password', 'existing')
    expect(deps.store.rate).toHaveBeenCalledWith(
      securityHash(deps.hashKey, 'rate', `login:${USER}`),
      20,
      900,
    )
    if (identifier.includes('Example'))
      expect(deps.store.userForEmail).toHaveBeenCalledWith('alice@example.com')
    else expect(deps.store.userForEmail).not.toHaveBeenCalled()
  },
)

it('rejects unknown and unverified emails without guessing usernames or sending codes', async () => {
  account.email = null
  for (const action of ['login', 'login.sms']) {
    await expect(
      securityAction(deps, { action, username: 'alice@example.com', password: 'password' }, 'ip'),
    ).rejects.toMatchObject({
      status: 401,
      message: 'Wrong username, email or password.',
      methods: undefined,
    })
  }
  expect(deps.login).not.toHaveBeenCalled()
  expect(deps.send).not.toHaveBeenCalled()
})

it('requires the existing authenticator factor after resolving an email login', async () => {
  account.totp_secret = `encrypted:${SECRET}`
  const input = {
    action: 'login',
    username: 'ALICE@EXAMPLE.COM',
    password: 'password',
    deviceId: 'existing',
  }
  await expect(securityAction(deps, input, 'ip')).rejects.toMatchObject({
    status: 401,
    methods: ['totp'],
  })
  expect(deps.login).toHaveBeenCalledExactlyOnceWith(USER, 'password')
  expect(deps.logout).toHaveBeenCalledWith('token')
  vi.mocked(deps.store.authorize).mockResolvedValue(false)
  await expect(
    securityAction(deps, { ...input, factor: { type: 'totp', code: '000000' } }, 'ip'),
  ).rejects.toMatchObject({ status: 400 })
  expect(deps.login).not.toHaveBeenCalledWith(USER, 'password', 'existing')
  vi.mocked(deps.store.authorize).mockResolvedValue(true)
  await securityAction(
    deps,
    { ...input, factor: { type: 'totp', code: totpCode(SECRET, Math.floor(deps.now() / 30000)) } },
    'ip',
  )
  expect(deps.login).toHaveBeenLastCalledWith(USER, 'password', 'existing')
})

it('resolves email for SMS login and verifies the password before sending', async () => {
  account.sms_enabled = true
  const input = { action: 'login.sms', username: 'Alice@Example.com', password: 'password' }
  vi.mocked(deps.login).mockRejectedValueOnce(new Error('bad password'))
  await expect(securityAction(deps, input, 'ip')).rejects.toThrow('bad password')
  expect(deps.send).not.toHaveBeenCalled()
  const result = await securityAction(deps, input, 'ip')
  expect(rows.get(result.challengeId as string)).toMatchObject({
    user_id: USER,
    purpose: 'login_sms',
  })
  expect(deps.send).toHaveBeenCalledWith('sms', account.phone, expect.any(String), undefined)
})

it('fails closed if the verified email lookup is unavailable', async () => {
  vi.mocked(deps.store.userForEmail).mockRejectedValue(new Error('security_store_unavailable'))
  await expect(
    securityAction(
      deps,
      { action: 'login', username: 'alice@example.com', password: 'password' },
      'ip',
    ),
  ).rejects.toThrow('security_store_unavailable')
  expect(deps.login).not.toHaveBeenCalled()
})

it('binds OpenID completion to the browser, Matrix user and current factor policy', async () => {
  account.totp_secret = 'encrypted:' + SECRET
  const session = { user_id: USER, device_id: 'new-device', access_token: 'test-session' }
  const pending = { ...(await beginOpenIdChallenge(deps, USER, session)), user: USER }
  expect(await completeOpenIdChallenge(deps, pending, 'status')).toEqual({ methods: ['totp'] })
  await expect(
    completeOpenIdChallenge(deps, { ...pending, secret: 'different' }, 'finish'),
  ).rejects.toThrow()
  await expect(
    completeOpenIdChallenge(deps, { ...pending, user: '@other:heardme.app' }, 'status'),
  ).rejects.toThrow()
  await expect(completeOpenIdChallenge(deps, pending, 'finish')).rejects.toMatchObject({
    status: 401,
  })
  const factor = { type: 'totp' as const, code: totpCode(SECRET, Math.floor(deps.now() / 30000)) }
  vi.mocked(deps.store.authorize).mockResolvedValueOnce(false)
  await expect(completeOpenIdChallenge(deps, pending, 'finish', factor)).rejects.toThrow()
  const completed = await completeOpenIdChallenge(deps, pending, 'finish', factor)
  expect(completed).toMatchObject({ session })
  expect(
    await securitySummary(deps, USER, {
      token: session.access_token,
      cookie: 'settingsCookie' in completed ? completed.settingsCookie : undefined,
    }),
  ).toMatchObject({ usualMethod: 'totp', confirmedUntil: deps.now() + CONFIRMATION_MS })
  account.version++
  await expect(completeOpenIdChallenge(deps, pending, 'finish', factor)).rejects.toThrow()
})

it('checks delivery only for the issued message and within the code lifetime', async () => {
  account.sms_enabled = true
  vi.mocked(deps.send).mockResolvedValue(12345)
  const { deliveryReceipt } = await securityAction(
    deps,
    { action: 'login.sms', username: 'alice', password: 'password' },
    'ip',
  )
  const receipt = String(deliveryReceipt)
  const check = (value: string) =>
    securityAction(deps, { action: 'sms.delivery', receipt: value }, 'ip')
  await expect(check(receipt.replace('12345.', '67890.'))).rejects.toMatchObject({ status: 400 })
  expect(deps.smsDelivery).not.toHaveBeenCalled()
  await expect(check(receipt)).resolves.toEqual({ status: 'pending' })
  expect(deps.smsDelivery).toHaveBeenCalledExactlyOnceWith(12345)
  const issued = deps.now()
  deps.now = () => issued + 600_001
  await expect(check(receipt)).resolves.toEqual({ status: 'expired' })
  expect(deps.smsDelivery).toHaveBeenCalledTimes(1)
})

it.each(['phone', 'totp'] as const)(
  'issues backup codes only for first enrollment via %s',
  async (method) => {
    const start = await securityAction(
      deps,
      method === 'phone'
        ? { action: 'phone.start', phone: '+15555550123', password: 'password' }
        : { action: 'totp.start', password: 'password' },
      'ip',
      USER,
    )
    const code =
      method === 'phone'
        ? vi.mocked(deps.send).mock.calls[0]![2]
        : totpCode(String(start.secret), Math.floor(deps.now() / 30000))
    const verify = { action: method + '.verify', challengeId: start.challengeId, code }
    const result = await securityAction(deps, verify, 'ip', USER)
    const codes = result.backupCodes as string[]
    expect(codes).toHaveLength(10)
    const hashes = codes.map((value) => securityHash(deps.hashKey, 'backup:' + USER, value))
    expect(vi.mocked(deps.store.authorize).mock.lastCall?.[5]).toMatchObject({
      backup_hashes: hashes,
    })
  },
)

it.each([
  ['phone', 'totp', 3],
  ['totp', 'phone', 3],
  ['phone', 'phone', 3],
  ['totp', 'totp', 3],
  ['phone', 'totp', 0],
  ['totp', 'phone', 0],
] as const)(
  'preserves %s enrollment backup state when verifying %s with %i unused codes',
  async (existing, method, count) => {
    account.sms_enabled = existing === 'phone'
    if (existing === 'totp') account.totp_secret = 'encrypted:' + SECRET
    account.backup_hashes = Array.from({ length: count }, (_, index) => 'existing-hash-' + index)
    const browser = { token: 'settings-session' }
    const factor =
      existing === 'phone'
        ? {
            type: 'sms',
            challengeId: (await securityAction(deps, { action: 'step.sms' }, 'ip', USER, browser))
              .challengeId,
            code: vi.mocked(deps.send).mock.lastCall![2],
          }
        : { type: 'totp', code: totpCode(SECRET, Math.floor(deps.now() / 30000)) }
    const confirmed = await securityAction(
      deps,
      { action: 'settings.confirm', factor },
      'ip',
      USER,
      browser,
    )
    const session = { ...browser, cookie: String(confirmed.settingsCookie) }
    const start = await securityAction(
      deps,
      method === 'phone'
        ? { action: 'phone.start', phone: '+15555550123' }
        : { action: 'totp.start' },
      'ip',
      USER,
      session,
    )
    const code =
      method === 'phone'
        ? vi.mocked(deps.send).mock.lastCall![2]
        : totpCode(String(start.secret), Math.floor(deps.now() / 30000))
    const result = await securityAction(
      deps,
      { action: method + '.verify', challengeId: start.challengeId, code },
      'ip',
      USER,
      session,
    )
    expect(result).not.toHaveProperty('backupCodes')
    expect(result.settingsCookie).toEqual(expect.any(String))
    const change = vi.mocked(deps.store.authorize).mock.lastCall![5]
    expect(change).toMatchObject(
      method === 'phone'
        ? { phone: '+15555550123', sms_enabled: true }
        : { totp_secret: 'encrypted:' + start.secret },
    )
    expect(change).not.toHaveProperty('backup_hashes')
  },
)

it('replaces the backup set only after authorization using an existing backup code', async () => {
  account.sms_enabled = true
  const saved = '1234567890abcdefabcdefab'
  const currentHash = securityHash(deps.hashKey, 'backup:' + USER, saved)
  account.backup_hashes = [currentHash]
  vi.mocked(deps.store.authorize).mockImplementation(
    async (a, proof, _required, _c, _hash, change) => {
      if (!a.backup_hashes.includes(String(proof.backup_hash))) return false
      a.backup_hashes = change!.backup_hashes as string[]
      return true
    },
  )
  const replace = (code: string) =>
    securityAction(
      deps,
      { action: 'backup.regenerate', password: 'password', factor: { type: 'backup', code } },
      'ip',
      USER,
    )
  await expect(replace('wrong')).rejects.toMatchObject({ status: 400 })
  expect(account.backup_hashes).toEqual([currentHash])
  const result = await replace(saved)
  expect(result.backupCodes).toHaveLength(10)
  expect(account.backup_hashes).toEqual(
    (result.backupCodes as string[]).map((code) =>
      securityHash(deps.hashKey, 'backup:' + USER, code),
    ),
  )
  await expect(replace(saved)).rejects.toMatchObject({ status: 400 })
})

it('reuses a verified login on its exact session, preserves its deadline across edits, and expires', async () => {
  account.totp_secret = 'encrypted:' + SECRET
  const until = deps.now() + CONFIRMATION_MS
  const login = await securityAction(
    deps,
    {
      action: 'login',
      username: 'alice',
      password: 'password',
      factor: { type: 'totp', code: totpCode(SECRET, Math.floor(deps.now() / 30000)) },
    },
    'ip',
  )
  const browser = { token: 'token', cookie: String(login.settingsCookie) }
  const response = securityResponse(login)
  expect(await response.json()).toEqual({ session: login.session })
  expect(response.headers.get('set-cookie')).toContain('HttpOnly')
  expect(response.headers.get('set-cookie')).toContain('Path=/api/security')
  expect(await securitySummary(deps, USER, browser)).toMatchObject({ confirmedUntil: until })
  const edit = { action: 'backup.regenerate' }
  vi.mocked(deps.store.authorize).mockClear()
  for (const session of [
    { ...browser, token: 'other-device' },
    { ...browser, cookie: browser.cookie + '0' },
    { token: browser.token },
  ])
    await expect(securityAction(deps, edit, 'ip', USER, session)).rejects.toMatchObject({
      status: 428,
    })
  await expect(
    securityAction(deps, edit, 'ip', '@other:heardme.app', browser),
  ).rejects.toMatchObject({ status: 428 })
  expect(deps.store.authorize).not.toHaveBeenCalled()
  deps.now = () => until - 1
  const edited = await securityAction(deps, edit, 'ip', USER, browser)
  expect(edited.backupCodes).toHaveLength(10)
  expect(deps.store.authorize).toHaveBeenCalledWith(account, {}, false, null, null, {
    backup_hashes: expect.any(Array),
  })
  account.version++
  await expect(securityAction(deps, edit, 'ip', USER, browser)).rejects.toMatchObject({
    status: 428,
  })
  browser.cookie = String(edited.settingsCookie)
  expect(await securitySummary(deps, USER, browser)).toMatchObject({ confirmedUntil: until })
  deps.now = () => until
  expect(await securitySummary(deps, USER, browser)).toMatchObject({
    confirmedUntil: 0,
    usualMethod: 'totp',
  })
  await expect(securityAction(deps, edit, 'ip', USER, browser)).rejects.toMatchObject({
    status: 428,
  })
})

it('confirms an authenticated session once with an enrolled method and rejects failed proof', async () => {
  account.sms_enabled = true
  account.totp_secret = 'encrypted:' + SECRET
  const browser = { token: 'device' }
  await expect(
    securityAction(deps, { action: 'settings.confirm', password: 'password' }, 'ip', USER, browser),
  ).rejects.toMatchObject({ status: 400 })
  const { challengeId } = await securityAction(deps, { action: 'step.sms' }, 'ip', USER, browser)
  const code = vi.mocked(deps.send).mock.calls[0]![2]
  const confirm = { action: 'settings.confirm', factor: { type: 'sms', code, challengeId } }
  vi.mocked(deps.store.authorize).mockResolvedValueOnce(false)
  await expect(securityAction(deps, confirm, 'ip', USER, browser)).rejects.toMatchObject({
    status: 400,
  })
  const result = await securityAction(deps, confirm, 'ip', USER, browser)
  const session = { ...browser, cookie: String(result.settingsCookie) }
  expect(deps.store.authorize).toHaveBeenLastCalledWith(
    account,
    {
      sms_id: challengeId,
      sms_hash: securityHash(deps.hashKey, String(challengeId), code),
      sms_purpose: 'step_sms',
    },
    true,
    null,
    null,
    {},
  )
  expect(await securitySummary(deps, USER, session)).toMatchObject({
    usualMethod: 'sms',
    confirmedUntil: result.confirmedUntil,
  })
  expect(deps.login).not.toHaveBeenCalled()
  await expect(
    securityAction(deps, { action: 'email.start', email: 'new@example.com' }, 'ip', USER, session),
  ).rejects.toMatchObject({ status: 428 })
})

it('requires a password for first enrollment and grants no settings confirmation on password-only login', async () => {
  const ordinary = await securityAction(
    deps,
    {
      action: 'login',
      username: 'alice',
      password: 'password',
      factor: { type: 'backup', code: 'unused' },
    },
    'ip',
  )
  expect(ordinary.settingsCookie).toBeUndefined()
  const browser = { token: 'current-device' }
  await expect(
    securityAction(deps, { action: 'settings.confirm' }, 'ip', USER, browser),
  ).rejects.toMatchObject({ status: 400 })
  await expect(
    securityAction(deps, { action: 'settings.confirm', password: 'password' }, 'ip'),
  ).rejects.toMatchObject({ status: 401 })
  const result = await securityAction(
    deps,
    { action: 'settings.confirm', password: 'password' },
    'ip',
    USER,
    browser,
  )
  expect(result.confirmedUntil).toBe(deps.now() + CONFIRMATION_MS)
  expect(deps.logout).toHaveBeenCalledWith('token')
  const session = { ...browser, cookie: String(result.settingsCookie) }
  const started = await securityAction(
    deps,
    { action: 'phone.start', phone: '+15555550123' },
    'ip',
    USER,
    session,
  )
  expect(started.challengeId).toBeTruthy()
  vi.mocked(deps.store.authorize).mockResolvedValueOnce(false)
  await expect(
    securityAction(
      deps,
      { action: 'phone.verify', challengeId: started.challengeId, code: '00000000' },
      'ip',
      USER,
      session,
    ),
  ).rejects.toMatchObject({ status: 400 })
})

it('only sends member sign-in codes after opt-in and password verification', async () => {
  const request = { action: 'login.email', username: 'alice', password: 'password' }
  await expect(securityAction(deps, request, 'ip')).rejects.toThrow('not enabled')
  expect(deps.send).not.toHaveBeenCalled()
  account.email_enabled = true
  vi.mocked(deps.login).mockRejectedValueOnce(new Error('Wrong password'))
  await expect(securityAction(deps, request, 'ip')).rejects.toThrow('Wrong password')
  expect(deps.send).not.toHaveBeenCalled()
  const { challengeId } = await securityAction(deps, request, 'ip')
  const [channel, to, code] = vi.mocked(deps.send).mock.calls[0]!
  expect([channel, to]).toEqual(['email', account.email])
  expect(rows.get(challengeId as string)?.purpose).toBe('login_email')
  await expect(securityAction(deps, { ...request, action: 'login' }, 'ip')).rejects.toMatchObject({
    methods: ['email'],
  })
  const result = await securityAction(
    deps,
    { ...request, action: 'login', factor: { type: 'email', challengeId, code } },
    'ip',
  )
  expect(result.session).toBeDefined()
  expect(result.settingsCookie).toEqual(expect.stringContaining('.email.'))
})

it('enrolls email against the verified address and preserves existing backup codes', async () => {
  account.sms_enabled = true
  account.backup_hashes = ['saved']
  const browser = { token: 'token' }
  const { settingsCookie } = await securityAction(
    deps,
    { action: 'settings.confirm', factor: { type: 'backup', code: 'saved' } },
    'ip',
    USER,
    browser,
  )
  const { challengeId } = await securityAction(deps, { action: 'emailFactor.start' }, 'ip', USER, {
    ...browser,
    cookie: settingsCookie as string,
  })
  const result = await securityAction(
    deps,
    { action: 'emailFactor.verify', challengeId, code: vi.mocked(deps.send).mock.calls[0]![2] },
    'ip',
    USER,
    browser,
  )
  expect(result.backupCodes).toBeUndefined()
  expect(deps.store.authorize).toHaveBeenLastCalledWith(
    account,
    {},
    false,
    expect.objectContaining({ purpose: 'emailFactor' }),
    expect.any(String),
    { email_enabled: true },
  )
})

it('requires independent proof when resetting a password protected by email codes', async () => {
  account.email_enabled = true
  account.backup_hashes = ['saved']
  const { challengeId } = await securityAction(
    deps,
    { action: 'reset.start', username: 'alice', email: account.email },
    'ip',
  )
  const verified = await securityAction(
    deps,
    { action: 'reset.verify', challengeId, code: vi.mocked(deps.send).mock.calls[0]![2] },
    'ip',
  )
  expect(verified.methods).toEqual(['backup'])
  await expect(
    securityAction(
      deps,
      {
        action: 'reset.finish',
        challengeId: verified.challengeId,
        code: verified.code,
        newPassword: 'a long new password',
        factor: { type: 'email', code: '12345678', challengeId },
      },
      'ip',
    ),
  ).rejects.toThrow('another verification method')
  expect(deps.resetPassword).not.toHaveBeenCalled()
})
