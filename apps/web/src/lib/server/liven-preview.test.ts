import { expect, it, vi } from 'vitest'
import { loadLivenPreview } from './liven-preview'
import type { LivenLinkFlowDeps } from './liven-link-flow'
function fixture() {
  const target = {
    id: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
    version: '4d96da49-4d12-4a72-9eac-417141eb0fe2',
    matrix_user_id: '@alex:test',
  }
  const intentId = '4d96da49-4d12-4a72-9eac-417141eb0fe3'
  const tokens = {
    access_token: 'private-token',
    token_type: 'Bearer',
    expires_in: 900,
    refresh_token: 'private-refresh',
    scope: 'profile:read profile:link',
    link: {
      id: 'link',
      epoch: intentId,
      profileId: 'profile',
      target: { accountId: target.id, kind: 'human' },
      descriptionAudience: 'encrypted_profile',
      grantExpiresAt: '2099-01-01T00:00:00Z',
    },
  }
  const intent = {
    id: intentId,
    actor_user_id: '@alex:test',
    target_id: target.id,
    expected_version: target.version,
    status: 'candidate',
    expires_at: '2099-01-01T00:00:00Z',
    secret_ciphertext: JSON.stringify({ tokens, targetUserId: '@alex:test' }),
  }
  const deps = {
    store: {
      candidate: vi.fn().mockResolvedValue(intent),
      target: vi.fn().mockResolvedValue(target),
    },
    decrypt: vi.fn((s: string) => s),
    canControl: vi.fn().mockResolvedValue('human'),
    client: { readProjection: vi.fn().mockResolvedValue({ displayName: 'Alex' }) },
  } as unknown as LivenLinkFlowDeps
  return { deps, target, intent, intentId }
}
it('checks the initiating actor before decrypting credentials', async () => {
  const { deps, intentId } = fixture()
  await expect(loadLivenPreview(deps, '@other:test', intentId)).rejects.toThrow()
  expect(deps.decrypt).not.toHaveBeenCalled()
  expect(deps.client.readProjection).not.toHaveBeenCalled()
})
it.each(['authority', 'version', 'expiry'])(
  'rejects stale %s before source access',
  async (change) => {
    const { deps, intentId, target, intent } = fixture()
    if (change === 'authority') vi.mocked(deps.canControl).mockResolvedValue(null)
    if (change === 'version') target.version = 'changed'
    if (change === 'expiry') intent.expires_at = '2000-01-01T00:00:00Z'
    await expect(loadLivenPreview(deps, '@alex:test', intentId)).rejects.toThrow()
    expect(deps.client.readProjection).not.toHaveBeenCalled()
  },
)
it('reads a candidate for the authorized actor without applying it', async () => {
  const { deps, intentId } = fixture()
  expect((await loadLivenPreview(deps, '@alex:test', intentId)).projection.displayName).toBe('Alex')
  expect(deps.store.candidate).toHaveBeenCalledWith('@alex:test', intentId)
})

it('rotates an expiring token once before reading the projection', async () => {
  const { deps, intent, intentId } = fixture()
  const secret = JSON.parse(intent.secret_ciphertext)
  intent.secret_ciphertext = JSON.stringify({
    ...secret,
    tokenExpiresAt: '2000-01-01T00:00:00.000Z',
  })
  deps.store.transition = vi.fn().mockResolvedValue(true)
  deps.encrypt = vi.fn((value: string) => value)
  deps.client.refreshTokens = vi
    .fn()
    .mockResolvedValue({ ...secret.tokens, access_token: 'renewed' })
  await loadLivenPreview(deps, '@alex:test', intentId)
  expect(deps.client.refreshTokens).toHaveBeenCalledTimes(1)
  expect(deps.client.readProjection).toHaveBeenCalledWith(
    expect.objectContaining({ access_token: 'renewed' }),
  )
  expect(deps.store.transition).toHaveBeenCalledWith(
    intentId,
    'refreshing',
    'candidate',
    expect.any(String),
  )
})
it('retains encrypted revocation credentials after an ambiguous refresh failure', async () => {
  const { deps, intent, intentId } = fixture()
  const secret = JSON.parse(intent.secret_ciphertext)
  intent.secret_ciphertext = JSON.stringify({
    ...secret,
    tokenExpiresAt: '2000-01-01T00:00:00.000Z',
  })
  deps.store.transition = vi.fn().mockResolvedValue(true)
  deps.encrypt = vi.fn(() => 'encrypted-revocation-only')
  deps.client.refreshTokens = vi.fn().mockRejectedValue(new Error('connection lost'))
  deps.client.unlink = vi.fn().mockRejectedValue(new Error('unavailable'))
  await expect(loadLivenPreview(deps, '@alex:test', intentId)).rejects.toThrow('reconnect')
  expect(deps.client.refreshTokens).toHaveBeenCalledTimes(1)
  expect(deps.client.readProjection).not.toHaveBeenCalled()
  expect(deps.store.transition).toHaveBeenCalledWith(
    intentId,
    'refreshing',
    'failed',
    'encrypted-revocation-only',
  )
})
it('does not rotate a token when another request owns refresh', async () => {
  const { deps, intent, intentId } = fixture()
  intent.secret_ciphertext = JSON.stringify({
    ...JSON.parse(intent.secret_ciphertext),
    tokenExpiresAt: '2000-01-01T00:00:00.000Z',
  })
  deps.store.transition = vi.fn().mockResolvedValue(false)
  deps.client.refreshTokens = vi.fn()
  await expect(loadLivenPreview(deps, '@alex:test', intentId)).rejects.toThrow('updating')
  expect(deps.client.refreshTokens).not.toHaveBeenCalled()
})
