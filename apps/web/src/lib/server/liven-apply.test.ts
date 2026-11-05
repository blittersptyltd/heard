import { beforeEach, expect, it, vi } from 'vitest'
import { prepareLivenApply } from './liven-apply'
import { loadLivenPreview } from './liven-preview'
import type { LivenLinkFlowDeps } from './liven-link-flow'
vi.mock('./liven-preview', () => ({ loadLivenPreview: vi.fn() }))
const actor = '@alex:test'
const request = {
  intentId: '4d96da49-4d12-4a72-9eac-417141eb0fe1',
  operationId: '4d96da49-4d12-4a72-9eac-417141eb0fe2',
  projectionId: 'approved',
  contentHash: 'a'.repeat(64),
  crop: null,
}
function fixture() {
  return {
    store: {
      operation: vi.fn().mockResolvedValue(null),
      target: vi.fn().mockResolvedValue({ version: 'current-version' }),
      claimOperation: vi
        .fn()
        .mockResolvedValue({ status: 'applying', attemptId: request.operationId }),
      finishOperation: vi.fn().mockResolvedValue(undefined),
    },
    client: {
      authorizeApply: vi.fn().mockResolvedValue({ expiresAt: '2099-01-01T00:00:00.000Z' }),
    },
  } as unknown as LivenLinkFlowDeps
}
beforeEach(() => {
  vi.mocked(loadLivenPreview).mockReset()
  vi.mocked(loadLivenPreview).mockResolvedValue({
    targetUserId: actor,
    projection: { ...request, revision: 1, featuredImage: null },
    tokens: {},
  } as unknown as Awaited<ReturnType<typeof loadLivenPreview>>)
})
it('authorizes the reviewed revision with the current target version', async () => {
  const deps = fixture()
  expect((await prepareLivenApply(deps, actor, request)).status).toBe('authorized')
  expect(deps.client.authorizeApply).toHaveBeenCalledWith(
    {},
    expect.objectContaining({
      projectionId: 'approved',
      contentHash: request.contentHash,
      expectedTargetVersion: 'current-version',
    }),
  )
})
it('rejects changed source data before claiming or authorizing writes', async () => {
  const deps = fixture()
  await expect(
    prepareLivenApply(deps, actor, { ...request, contentHash: 'b'.repeat(64) }),
  ).rejects.toThrow('Profile changed')
  expect(deps.store.claimOperation).not.toHaveBeenCalled()
  expect(deps.client.authorizeApply).not.toHaveBeenCalled()
})
it('releases a failed authorization for an explicit retry', async () => {
  const deps = fixture()
  vi.mocked(deps.client.authorizeApply).mockRejectedValue(new Error('revoked'))
  await expect(prepareLivenApply(deps, actor, request)).rejects.toThrow('could not be authorized')
  expect(deps.store.finishOperation).toHaveBeenCalledWith(
    actor,
    request.operationId,
    false,
    request.operationId,
  )
})
it('rejects operation ID reuse with different input before reading the source', async () => {
  const deps = fixture()
  vi.mocked(deps.store.operation).mockResolvedValue({
    status: 'complete',
    request_hash: 'different',
    intent_id: request.intentId,
  })
  await expect(prepareLivenApply(deps, actor, request)).rejects.toThrow('Operation changed')
  expect(loadLivenPreview).not.toHaveBeenCalled()
})
it('rejects a crop for an image-free profile', async () => {
  const deps = fixture()
  await expect(
    prepareLivenApply(deps, actor, { ...request, crop: { x: 0, y: 0, width: 1, height: 1 } }),
  ).rejects.toThrow()
  expect(deps.store.claimOperation).not.toHaveBeenCalled()
})

it('only prepares a managed target when called by its authenticated connector path', async () => {
  const deps = fixture()
  vi.mocked(loadLivenPreview).mockResolvedValue({
    targetUserId: '@bot:test',
    projection: { ...request, revision: 1, featuredImage: null },
    tokens: {},
  } as never)
  await expect(prepareLivenApply(deps, actor, request)).rejects.toThrow('Managed-agent')
  expect(deps.store.claimOperation).not.toHaveBeenCalled()
  await expect(prepareLivenApply(deps, actor, request, '@other:test')).rejects.toThrow(
    'Managed-agent',
  )
  await expect(prepareLivenApply(deps, actor, request, '@bot:test')).resolves.toMatchObject({
    status: 'authorized',
  })
  expect(deps.store.target).toHaveBeenCalledWith('@bot:test')
})
