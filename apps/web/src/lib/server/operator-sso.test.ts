import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { authorizeOperator } from './operator-access'
import { FLOW, SESSION, operatorSso, seal, unseal } from './operator-sso'
import { GET } from '@/app/api/operator/sso/[step]/route'
const f = vi.hoisted(() => ({ matrix: vi.fn(), maybeSingle: vi.fn(), grant: vi.fn() }))
vi.mock('openid-client', async (load) => ({
  ...(await load<typeof import('openid-client')>()),
  authorizationCodeGrant: f.grant,
}))
vi.mock('./env', () => ({
  serverEnv: () => ({
    OPERATOR_CF_TEAM: 'example',
    OPERATOR_CF_CLIENT_ID: 'client',
    APP_ENCRYPTION_KEY: 'ab'.repeat(32),
    OPERATOR_CF_CLIENT_SECRET: 's'.repeat(40),
    ACCOUNT_SECURITY_APP_URL: 'https://heard.example',
    OPERATOR_USER_IDS: '@legacy:heard.example',
  }),
}))
vi.mock('./matrix-auth', () => ({ whoIs: f.matrix }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({ rpc: () => ({ maybeSingle: f.maybeSingle }) }),
}))
const cfg = operatorSso()!
const id = 'b6dbd707-cbf6-45c7-8e20-b1e54fc48dae'
beforeEach(() => {
  vi.resetAllMocks()
  f.maybeSingle.mockResolvedValue({
    data: { owner_id: id, display_name: 'Heard Admin', active: true },
  })
})
async function request(
  enrolled: boolean,
  method = 'GET',
  origin = cfg.origin,
  overrides: Record<string, string> = {},
  staffId?: string,
) {
  const token = await seal(
    cfg,
    SESSION,
    { sub: 'immutable-subject', email: 'owner@example.org', enrolled, staff_id: staffId },
    Math.floor(Date.now() / 1000) + 60,
  )
  return new NextRequest(cfg.origin + '/api/operator', {
    method,
    headers: { cookie: SESSION + '=' + token, origin, ...overrides },
  })
}
it('requires PKCE, state and nonce and binds an expiring flow cookie to the origin', async () => {
  const res = await GET(new NextRequest(cfg.origin + '/api/operator/sso/start'), {
    params: Promise.resolve({ step: 'start' }),
  })
  const auth = new URL(res.headers.get('location')!)
  expect(auth.origin).toBe('https://example.cloudflareaccess.com')
  expect(auth.searchParams.get('code_challenge_method')).toBe('S256')
  const flow = await unseal(cfg, FLOW, res.cookies.get(FLOW)!.value)
  expect(flow.state).toBe(auth.searchParams.get('state'))
  expect(flow.nonce).toBe(auth.searchParams.get('nonce'))
  expect(res.cookies.get(FLOW)).toMatchObject({
    secure: true,
    httpOnly: true,
    path: '/',
    maxAge: 300,
  })
})
it('does not accept an enrollment proof as an owner session, including after activation', async () => {
  await expect(authorizeOperator(await request(false))).rejects.toMatchObject({ status: 403 })
})
it('requires a still-active directory binding and checks the write origin', async () => {
  expect(await authorizeOperator(await request(true, 'POST'))).toBe('owner:' + id)
  await expect(
    authorizeOperator(await request(true, 'POST', 'https://elsewhere.example')),
  ).rejects.toMatchObject({ status: 403 })
  f.maybeSingle.mockResolvedValue({ data: null })
  await expect(authorizeOperator(await request(true))).rejects.toMatchObject({ status: 403 })
  expect(f.matrix).not.toHaveBeenCalled()
})
it('uses the explicit Matrix credential when both sessions are present', async () => {
  f.matrix.mockResolvedValue('@member:heard.example')
  await expect(
    authorizeOperator(await request(true, 'GET', cfg.origin, { Authorization: 'Bearer social' })),
  ).rejects.toMatchObject({ status: 403 })
  expect(f.maybeSingle).not.toHaveBeenCalled()
})
it.each([
  ['owner', 3600, 1800],
  ['owner', 240, 240],
  ['administrator', 3600, 600],
  ['moderator', 3600, 600],
] as const)(
  'limits %s sessions with %i seconds left at the provider to %i seconds',
  async (role, remaining, duration) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const now = Math.floor(Date.now() / 1000)
      if (role !== 'owner')
        f.maybeSingle
          .mockResolvedValueOnce({ data: null })
          .mockResolvedValueOnce({
            data: { owner_id: id, display_name: 'Staff', role, active: true },
          })
      f.grant.mockResolvedValue({
        claims: () => ({ email: 'owner@example.org', sub: 'owner', exp: now + remaining }),
      })
      const flow = await seal(
        cfg,
        FLOW,
        { state: 'test', nonce: 'test', verifier: 'test' },
        now + 300,
      )
      const res = await GET(
        new NextRequest(cfg.callback + '?code=test', { headers: { cookie: FLOW + '=' + flow } }),
        { params: Promise.resolve({ step: 'callback' }) },
      )
      const session = res.cookies.get(SESSION)!
      expect(session).toMatchObject({
        maxAge: duration,
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
      })
      expect((await unseal(cfg, SESSION, session.value)).exp).toBe(now + duration)
      vi.setSystemTime((now + duration) * 1000)
      await expect(unseal(cfg, SESSION, session.value)).rejects.toThrow()
    } finally {
      vi.useRealTimers()
    }
  },
)

it('denies access during a directory outage and rechecks the same session on recovery', async () => {
  const req = await request(true)
  f.maybeSingle.mockResolvedValueOnce({ error: { message: 'unavailable' } })
  await expect(authorizeOperator(req, 'staff')).rejects.toMatchObject({ status: 503 })
  expect(await authorizeOperator(req, 'staff')).toBe('owner:' + id)
})

it('rejects an invalid cookie without consulting the directory', async () => {
  const req = await request(true, 'GET', cfg.origin, { cookie: SESSION + '=invalid' })
  await expect(authorizeOperator(req, 'staff')).rejects.toMatchObject({ status: 403 })
  expect(f.maybeSingle).not.toHaveBeenCalled()
})

it('rejects missing flow state before exchanging a callback', async () => {
  const res = await GET(new NextRequest(cfg.callback + '?code=no-flow'), {
    params: Promise.resolve({ step: 'callback' }),
  })
  expect(res.status).toBe(403)
  expect(res.cookies.has(SESSION)).toBe(false)
})

it.each(['moderator', 'administrator'] as const)(
  'enforces the %s role on every request',
  async (role) => {
    function directory(idInDirectory = id) {
      f.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({
        data: { owner_id: idInDirectory, display_name: 'Staff', role, active: true },
      })
    }
    const req = await request(true, 'GET', cfg.origin, {}, id)
    directory()
    expect(await authorizeOperator(req, 'moderate')).toBe(role + ':' + id)
    directory()
    if (role === 'moderator')
      await expect(authorizeOperator(req)).rejects.toMatchObject({ status: 403 })
    else expect(await authorizeOperator(req)).toBe(role + ':' + id)
    directory()
    await expect(authorizeOperator(req, 'staff')).rejects.toMatchObject({ status: 403 })
    directory('bbcf90cb-7990-4869-aac7-16fa5096066d')
    await expect(authorizeOperator(req, 'moderate')).rejects.toMatchObject({ status: 403 })
    f.maybeSingle.mockResolvedValue({ data: null })
    await expect(authorizeOperator(req, 'moderate')).rejects.toMatchObject({ status: 403 })
  },
)
