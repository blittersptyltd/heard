import { beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { GET as readGrant, POST as consent } from '@/app/api/security/oauth/route'
import { POST as exchange } from '@/app/oauth/token/route'
import { PROFILE_CALLBACK, PROFILE_ISSUER, PROFILE_RESOURCE } from '../profile-oauth'
const mocked = vi.hoisted(() => ({
  member: vi.fn(),
  summary: vi.fn(),
  upsert: vi.fn(),
  select: vi.fn(),
  rpc: vi.fn(),
}))
vi.mock('./matrix-auth', () => ({ whoIsDevice: mocked.member }))
vi.mock('./security-deps', () => ({ securityDeps: () => ({}) }))
vi.mock('./security', () => ({ securitySummary: mocked.summary }))
vi.mock('./env', () => ({
  serverEnv: () => ({
    AUTH_SECURITY_ENABLED: 'true',
    HOMESERVER_SERVICE_USER: '@service:heardme.app',
  }),
}))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({
    from: () => ({ upsert: mocked.upsert, select: mocked.select }),
    rpc: mocked.rpc,
  }),
}))
const user = '@member:heardme.app',
  verifier = 'a'.repeat(43)
const digest = (value: string) => createHash('sha256').update(value).digest('base64url')
const registration = {
  client_id: 'liven',
  redirect_uri: PROFILE_CALLBACK,
  resource: PROFILE_RESOURCE,
}
const query = new URLSearchParams({
  ...registration,
  state: 's'.repeat(32),
  scope: 'profile:propose',
  code_challenge_method: 'S256',
  response_type: 'code',
  code_challenge: digest(verifier),
}).toString()
const request = (member = user) =>
  new NextRequest(PROFILE_ISSUER + '/api/security/oauth', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer synthetic',
      origin: PROFILE_ISSUER,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ action: 'allow', query, member }),
  })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('NEXT_PUBLIC_SERVER_NAME', 'heardme.app')
  mocked.member.mockResolvedValue({ userId: user, deviceId: 'device' })
  mocked.summary.mockResolvedValue({ confirmedUntil: Date.now() + 60000 })
  mocked.upsert.mockReturnValue({ throwOnError: async () => ({}) })
})
it('requires a member, the displayed target and recent confirmation before issuing a code', async () => {
  expect((await consent(request('@another:heardme.app'))).status).toBe(400)
  mocked.summary.mockResolvedValue({ confirmedUntil: 0 })
  expect((await consent(request())).status).toBe(403)
  mocked.member.mockResolvedValue({ userId: '@ai.person:heardme.app', deviceId: 'device' })
  expect((await consent(request())).status).toBe(401)
  expect(mocked.upsert).not.toHaveBeenCalled()
})
it('exchanges the consent code using the same PKCE, registration and resource bindings', async () => {
  const decision = await consent(request())
  expect(decision.status).toBe(200)
  const callback = new URL((await decision.json()).redirect),
    code = callback.searchParams.get('code')!
  const [row] = mocked.upsert.mock.calls[0]!
  expect(row).toMatchObject({
    owner_id: user,
    code_hash: digest(code),
    challenge: digest(verifier),
    scope: 'profile:propose',
  })
  mocked.rpc.mockReturnValue({ throwOnError: async () => ({ data: true }) })
  const response = await exchange(
    new NextRequest(PROFILE_ISSUER + '/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({
        ...registration,
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
      }),
    }),
  )
  const token = await response.json()
  expect(token).toMatchObject({ token_type: 'Bearer', scope: 'profile:propose', expires_in: 300 })
  expect(mocked.rpc).toHaveBeenCalledWith('exchange_profile_oauth_code', {
    p_client: 'liven',
    p_redirect: PROFILE_CALLBACK,
    p_issuer: PROFILE_ISSUER,
    p_token: digest(token.access_token),
    p_code: row.code_hash,
    p_challenge: row.challenge,
  })
})

it('lists only the signed-in member’s proposal ID and authorization expiry', async () => {
  const match = vi.fn().mockReturnValue({
    maybeSingle: () => ({
      throwOnError: async () => ({
        data: {
          proposal_id: null,
          exchanged: true,
          token_hash: 'fixture-hash',
          token_expires_at: '2026-12-03T00:00:00Z',
        },
      }),
    }),
  })
  mocked.select.mockReturnValue({ match })
  const response = await readGrant(
    new NextRequest(PROFILE_ISSUER + '/api/security/oauth?view=summary', {
      headers: { Authorization: 'Bearer synthetic' },
    }),
  )
  expect(match).toHaveBeenCalledWith({ owner_id: user, client_id: 'liven', issuer: PROFILE_ISSUER })
  expect(await response.json()).toEqual({
    grant: { proposal_id: null, authorizedUntil: '2026-12-03T00:00:00Z' },
  })
})
