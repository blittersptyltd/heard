import { createHash, scryptSync } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { localOwnerSettings, SESSION, unseal } from '@/lib/server/operator-sso'
import { encryptSecret } from '@/lib/server/secrets'
import { totpCode, totpSecret } from '@/lib/server/security-crypto'
import { POST } from './route'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/server/env', () => ({
  serverEnv: () => ({
    OPERATOR_ACCESS_MODE: 'local-owner',
    ACCOUNT_SECURITY_APP_URL: 'https://heard.example',
    APP_ENCRYPTION_KEY: 'ab'.repeat(32),
  }),
}))
vi.mock('@/lib/server/supabase-admin', () => ({ createAdminClient: () => ({ rpc }) }))

const cfg = localOwnerSettings()!
const pending = '__Host-heard-owner-pending'
const password = 'fixture owner password'
const login = 'owner@example.org'
const salt = 'ab'.repeat(16)
const secret = totpSecret()
const record = {
  subject: 'test-owner',
  password_hash:
    salt +
    ':' +
    scryptSync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }).toString(
      'hex',
    ),
  factor: encryptSecret(secret),
}
const identity = { sub: record.subject, email: login }
const first = { action: 'password', login: ' OWNER@example.org ', password }
const step = Math.floor(Date.now() / 30000)
const code = totpCode(secret, step)
function post(body: unknown, cookie = '', origin = cfg.origin) {
  return POST(
    new NextRequest(cfg.origin + '/api/operator/local', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    }),
  )
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(step * 30000)
  rpc.mockReset().mockResolvedValue({ data: record })
})
afterEach(() => {
  vi.useRealTimers()
})
async function start() {
  const res = await post(first)
  expect(res.status).toBe(200)
  expect(res.cookies.get(SESSION)).toBeUndefined()
  expect(res.cookies.get(pending)).toMatchObject({
    httpOnly: true,
    secure: true,
    path: '/',
    maxAge: 300,
    sameSite: 'lax',
  })
  const value = res.cookies.get(pending)!.value
  const { challenge } = await res.json()
  expect(challenge).toMatch(/^[0-9a-f]{32}$/)
  expect(rpc).toHaveBeenCalledWith('begin_owner_login', { p_login: login })
  await expect(unseal(cfg, SESSION, value)).rejects.toThrow()
  return { cookie: pending + '=' + value, confirm: { action: 'confirm', challenge, code } }
}
it('rejects the old form, mixed steps and foreign origins before looking up an owner', async () => {
  expect((await post({ ...first, action: 'login', code })).status).toBe(400)
  expect((await post({ ...first, code })).status).toBe(400)
  expect((await post(first, '', 'https://other.example')).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})
it('keeps unknown and incorrect logins on step one with the same feedback', async () => {
  rpc.mockResolvedValueOnce({ data: null })
  const unknown = await post(first)
  const wrong = await post({ ...first, password: password + 'x' })
  expect(unknown.status).toBe(403)
  expect(wrong.status).toBe(403)
  expect(await unknown.json()).toEqual(await wrong.json())
  expect(wrong.cookies.get(pending)?.maxAge).toBe(0)
  expect(wrong.cookies.get(SESSION)).toBeUndefined()
})
it('issues a session only after the database accepts the authenticator step', async () => {
  const { confirm, cookie } = await start()
  rpc.mockResolvedValueOnce({ data: record }).mockResolvedValueOnce({ data: identity })
  const done = await post(confirm, cookie)
  expect(rpc).toHaveBeenLastCalledWith('finish_owner_login', {
    p_subject: record.subject,
    p_step: step,
    p_code: null,
  })
  expect(done.cookies.get(pending)?.maxAge).toBe(0)
  expect(await unseal(cfg, SESSION, done.cookies.get(SESSION)!.value)).toMatchObject({
    ...identity,
    enrolled: true,
  })
})
it('requires the matching pending cookie and challenge and expires after five minutes', async () => {
  const { confirm, cookie } = await start()
  for (const res of [
    await post(confirm),
    await post({ ...confirm, challenge: '00'.repeat(16) }, cookie),
  ]) {
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ restart: true })
  }
  vi.advanceTimersByTime(301000)
  expect((await post(confirm, cookie)).status).toBe(403)
  expect(rpc).toHaveBeenCalledTimes(1)
  expect((await post({ action: 'cancel-login' }, cookie)).cookies.get(pending)?.maxAge).toBe(0)
})
it('allows a fresh code after an incorrect or previously used authenticator code', async () => {
  const { confirm, cookie } = await start()
  const wrong = ['111111', '222222', '333333', '444444'].find(
    (c) => ![step, step - 1, step + 1].some((t) => totpCode(secret, t) === c),
  )
  const invalid = await post({ ...confirm, code: wrong }, cookie)
  expect(invalid.status).toBe(403)
  expect(rpc).toHaveBeenCalledTimes(2)
  rpc.mockResolvedValueOnce({ data: record }).mockResolvedValueOnce({ data: null })
  const used = await post(confirm, cookie)
  expect(used.status).toBe(403)
  expect(used.cookies.get(SESSION)).toBeUndefined()
  expect(used.cookies.get(pending)).toBeUndefined()
  expect(await used.json()).toEqual(await invalid.json())
})
it('checks a recovery code through the single-use database operation', async () => {
  const { confirm, cookie } = await start()
  const recovery = 'CD'.repeat(12)
  for (const data of [identity, null]) {
    rpc.mockResolvedValueOnce({ data: record }).mockResolvedValueOnce({ data })
    const done = await post({ ...confirm, code: recovery }, cookie)
    expect(rpc).toHaveBeenLastCalledWith('finish_owner_login', {
      p_subject: record.subject,
      p_step: null,
      p_code: createHash('sha256').update(recovery.toLowerCase()).digest('hex'),
    })
    expect(done.status).toBe(data ? 200 : 403)
    expect(!!done.cookies.get(SESSION)).toBe(!!data)
  }
})
it('respects rate limiting and restarts when the owner credentials change', async () => {
  const { confirm, cookie } = await start()
  for (const data of [
    null,
    { ...record, factor: encryptSecret(totpSecret()) },
    { ...record, password_hash: 'changed' },
  ]) {
    rpc.mockResolvedValueOnce({ data })
    const res = await post(confirm, cookie)
    expect(res.status).toBe(data ? 403 : 429)
    expect(await res.json()).toMatchObject({ restart: true })
    expect(res.cookies.get(pending)?.maxAge).toBe(0)
    expect(res.cookies.get(SESSION)).toBeUndefined()
  }
})
