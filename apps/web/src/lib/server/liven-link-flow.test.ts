import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import {
  finishPendingLivenAgentSetup,
  finishLivenLink,
  beginLivenLink,
  type LivenLinkFlowDeps,
} from './liven-link-flow'
import type { LinkIntent } from './liven-link-store'
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
function fixture() {
  const target = {
    id: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
    version: '4d96da49-4d12-4a72-9eac-417141eb0fe2',
    matrix_user_id: '@alex:test',
  }
  const intent: LinkIntent = {
    id: '4d96da49-4d12-4a72-9eac-417141eb0fe3',
    actor_user_id: '@alex:test',
    target_id: target.id,
    expected_version: target.version,
    state_hash: hash('state'),
    browser_hash: hash('browser'),
    status: 'pending',
    expires_at: '2099-01-01T00:00:00Z',
    secret_ciphertext: JSON.stringify({
      state: 'state',
      verifier: 'verifier',
      targetUserId: '@alex:test',
      kind: 'human',
    }),
  }
  const exchange = vi.fn().mockResolvedValue({
    link: { id: 'remote', grantExpiresAt: '2099-01-01T00:00:00Z' },
    access_token: 'private-token',
    expires_in: 900,
  })
  const deps: LivenLinkFlowDeps = {
    issuer: 'https://liven.test',
    encrypt: (s) => `encrypted:${s}`,
    decrypt: (s) => s,
    canControl: vi.fn().mockResolvedValue('human'),
    client: {
      exchangeCode: exchange,
      finishAgentSetup: vi.fn(),
      beginIntent: vi.fn().mockResolvedValue({
        authorizationUrl: 'https://liven.test/oauth/authorize',
        journeyExpiresAt: '2099-01-01T00:00:00Z',
      }),
      readProjection: vi.fn(),
      readImage: vi.fn(),
      refreshTokens: vi.fn(),
      authorizeApply: vi.fn(),
      unlink: vi.fn(),
    },
    store: {
      target: vi.fn().mockResolvedValue(target),
      setupForTarget: vi.fn(),
      candidate: vi.fn(),
      claimOperation: vi.fn(),
      finishOperation: vi.fn(),
      owned: vi.fn(),
      active: vi.fn(),
      operation: vi.fn(),
      cancel: vi.fn(),
      clearSecret: vi.fn(),
      find: vi.fn().mockResolvedValue(intent),
      insert: vi.fn(),
      transition: vi.fn(async (_id, from, status, secret) => {
        if (intent.status !== from) return false
        intent.status = status
        intent.secret_ciphertext = secret
        return true
      }),
    },
  }
  return {
    deps,
    intent,
    target,
    exchange,
    query: new URLSearchParams({ state: 'state', iss: deps.issuer, code: 'code' }),
  }
}
it('requires target authority before creating remote state', async () => {
  const { deps } = fixture()
  vi.mocked(deps.canControl).mockResolvedValue(null)
  await expect(
    beginLivenLink(deps, '@other:test', { targetUserId: '@alex:test', mode: 'select' }),
  ).rejects.toThrow('denied')
  expect(deps.client.beginIntent).not.toHaveBeenCalled()
})
it('stores only hashed browser/state and encrypted PKCE material', async () => {
  const { deps } = fixture()
  const result = await beginLivenLink(deps, '@alex:test', {
    targetUserId: '@alex:test',
    mode: 'select',
  })
  const stored = vi.mocked(deps.store.insert).mock.calls[0]![0]
  expect(stored.browser_hash).toBe(hash(result.browser))
  expect(stored.secret_ciphertext).toMatch(/^encrypted:/)
  expect(Date.parse(stored.expires_at)).toBeLessThanOrEqual(Date.now() + 600000)
})
it('claims callback once and saves a candidate, never an applied profile', async () => {
  const { deps, query, intent, exchange } = fixture()
  await expect(finishLivenLink(deps, query, 'browser')).resolves.toEqual({
    status: 'candidate',
    intentId: intent.id,
  })
  expect(intent.secret_ciphertext).toMatch(/^encrypted:/)
  await expect(finishLivenLink(deps, query, 'browser')).rejects.toThrow()
  expect(exchange).toHaveBeenCalledTimes(1)
})
it.each(['browser', 'authority', 'version', 'expiry'])(
  'rejects changed %s before exchange',
  async (changed) => {
    const { deps, query, intent, target, exchange } = fixture()
    if (changed === 'authority') vi.mocked(deps.canControl).mockResolvedValue(null)
    if (changed === 'version') target.version = 'changed'
    if (changed === 'expiry') intent.expires_at = '2000-01-01T00:00:00Z'
    await expect(
      finishLivenLink(deps, query, changed === 'browser' ? 'wrong' : 'browser'),
    ).rejects.toThrow()
    expect(exchange).not.toHaveBeenCalled()
  },
)
it('does not replay a code after an ambiguous exchange failure', async () => {
  const { deps, query, intent, exchange } = fixture()
  exchange.mockRejectedValue(new Error('timeout'))
  await expect(finishLivenLink(deps, query, 'browser')).rejects.toThrow('start again')
  expect(intent.status).toBe('failed')
  expect(intent.secret_ciphertext).toBeNull()
  await expect(finishLivenLink(deps, query, 'browser')).rejects.toThrow()
  expect(exchange).toHaveBeenCalledTimes(1)
})
it('cancels without exchanging or retaining the verifier', async () => {
  const { deps, query, intent, exchange } = fixture()
  query.delete('code')
  query.set('error', 'access_denied')
  expect(await finishLivenLink(deps, query, 'browser')).toEqual({
    status: 'cancelled',
    intentId: intent.id,
  })
  expect(intent.secret_ciphertext).toBeNull()
  expect(exchange).not.toHaveBeenCalled()
})

it('creates a human profile journey bound to the existing account with identity-only inputs', async () => {
  const { deps, target } = fixture()
  await beginLivenLink(deps, '@alex:test', { targetUserId: '@alex:test', mode: 'create' })
  expect(deps.client.beginIntent).toHaveBeenCalledWith({
    target: { accountId: target.id, kind: 'human', label: '@alex:test' },
    expectedTargetVersion: target.version,
    mode: 'create',
    descriptionAudience: 'encrypted_profile',
    state: expect.any(String),
    challenge: expect.any(String),
    operationId: expect.any(String),
  })
  expect(deps.store.transition).not.toHaveBeenCalled()
})

it('rejects private context added to a profile creation request', async () => {
  const { deps } = fixture()
  await expect(
    beginLivenLink(deps, '@alex:test', {
      targetUserId: '@alex:test',
      mode: 'create',
      biography: 'private context',
    }),
  ).rejects.toThrow()
  expect(deps.client.beginIntent).not.toHaveBeenCalled()
})
it('stores background application choice in the authenticated intent', async () => {
  const { deps } = fixture()
  await beginLivenLink(deps, '@alex:test', {
    targetUserId: '@alex:test',
    mode: 'select',
    autoApply: true,
  })
  const saved = vi.mocked(deps.store.insert).mock.calls[0]![0]
  expect(JSON.parse(saved.secret_ciphertext!.slice('encrypted:'.length)).autoApply).toBe(true)
})
it('forwards the Liven selected source without treating it as authority', async () => {
  const { deps } = fixture()
  const sourceProfileId = '11111111-1111-4111-8111-111111111111'
  await beginLivenLink(deps, '@alex:test', {
    targetUserId: '@alex:test',
    mode: 'select',
    sourceProfileId,
    autoApply: true,
  })
  expect(deps.client.beginIntent).toHaveBeenCalledWith(expect.objectContaining({ sourceProfileId }))
  vi.mocked(deps.canControl).mockResolvedValue(null)
  await expect(
    beginLivenLink(deps, '@other:test', {
      targetUserId: '@alex:test',
      mode: 'select',
      sourceProfileId,
    }),
  ).rejects.toThrow('access denied')
})

it('finishes a pending agent setup once using verified connector ownership, with no second browser consent', async () => {
  const { deps, intent, exchange } = fixture()
  vi.mocked(deps.canControl).mockResolvedValue('managed_agent')
  intent.secret_ciphertext = JSON.stringify({
    state: 'state',
    verifier: 'verifier',
    targetUserId: '@agent:test',
    kind: 'managed_agent',
    agentSetup: true,
    remoteIntentId: '11111111-1111-4111-8111-111111111111',
    autoApply: true,
  })
  vi.mocked(deps.store.setupForTarget).mockResolvedValue(intent)
  vi.mocked(deps.client.finishAgentSetup).mockResolvedValue({
    status: 'ready',
    code: 'code',
    state: 'state',
    iss: deps.issuer,
  })
  await finishPendingLivenAgentSetup(deps, '@alex:test', '@agent:test')
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(intent.status).toBe('candidate')
  expect(intent.secret_ciphertext).toContain('"agentSetup":true')
  await finishPendingLivenAgentSetup(deps, '@alex:test', '@agent:test')
  expect(exchange).toHaveBeenCalledTimes(1)
  expect(deps.client.finishAgentSetup).toHaveBeenCalledTimes(1)
})
it('releases the polling claim while consent is still pending, and does not poll for an unrelated owner', async () => {
  const { deps, intent } = fixture()
  vi.mocked(deps.canControl).mockResolvedValue('managed_agent')
  intent.secret_ciphertext = JSON.stringify({
    state: 'state',
    verifier: 'verifier',
    targetUserId: '@agent:test',
    kind: 'managed_agent',
    agentSetup: true,
    remoteIntentId: '11111111-1111-4111-8111-111111111111',
  })
  vi.mocked(deps.store.setupForTarget).mockResolvedValue(intent)
  vi.mocked(deps.client.finishAgentSetup).mockResolvedValue({ status: 'pending' })
  await finishPendingLivenAgentSetup(deps, '@alex:test', '@agent:test')
  expect(intent.status).toBe('pending')
  expect(deps.client.exchangeCode).not.toHaveBeenCalled()
  vi.mocked(deps.canControl).mockResolvedValue(null)
  await expect(finishPendingLivenAgentSetup(deps, '@other:test', '@agent:test')).rejects.toThrow(
    'Not manager',
  )
  expect(deps.client.finishAgentSetup).toHaveBeenCalledTimes(1)
})
