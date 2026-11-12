import { beforeEach, expect, it, vi } from 'vitest'
import {
  queueLivenOngoingUpdate,
  livenSyncOperationId,
  livenManagerJoinTargets,
} from './liven-ongoing-sync'
const read = vi.hoisted(() => vi.fn())
vi.mock('./liven-preview', () => ({ loadLivenPreview: read }))
function fixture(ongoingUpdates = true) {
  const deps = {
    canControl: vi.fn().mockResolvedValue('managed_agent'),
    store: {
      setupForTarget: vi.fn().mockResolvedValue(null),
      active: vi.fn().mockResolvedValue({ id: 'intent' }),
    },
    encrypt: vi.fn().mockReturnValue('encrypted'),
  }
  read.mockResolvedValue({
    linked: true,
    targetUserId: '@agent:test',
    tokens: { link: { ongoingUpdates } },
    projection: { projectionId: 'revision', contentHash: 'a'.repeat(64), featuredImage: null },
  })
  const query: any = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    upsert: vi.fn().mockResolvedValue({ error: null }),
  }
  const db = { from: vi.fn(() => query) }
  const baseline = vi.fn().mockResolvedValue({ displayname: 'Old', avatar_url: '' })
  return {
    deps,
    db,
    query,
    baseline,
    run: () =>
      queueLivenOngoingUpdate(deps as any, db as any, '@owner:test', '@agent:test', baseline),
  }
}
beforeEach(() => vi.clearAllMocks())
it('queues only standing consent and keeps a stable operation ID', async () => {
  const f = fixture()
  expect(await f.run()).toBe(livenSyncOperationId('intent', 'revision'))
  expect(f.query.upsert).toHaveBeenCalledWith(
    expect.objectContaining({ request_ciphertext: 'encrypted', target_user_id: '@agent:test' }),
    { onConflict: 'id', ignoreDuplicates: true },
  )
  f.query.maybeSingle.mockResolvedValue({ data: { id: 'existing' }, error: null })
  expect(await f.run()).toBeNull()
  expect(f.baseline).toHaveBeenCalledTimes(1)
})
it('does not turn a legacy one-off connection into ongoing authority', async () => {
  const f = fixture(false)
  expect(await f.run()).toBeNull()
  expect(f.db.from).not.toHaveBeenCalled()
})
it('checks target ownership before reading tokens and rejects a foreign linked target', async () => {
  const f = fixture()
  f.deps.canControl.mockResolvedValue(null as any)
  await expect(f.run()).rejects.toThrow('Not manager')
  expect(read).not.toHaveBeenCalled()
  f.deps.canControl.mockResolvedValue('managed_agent')
  read.mockResolvedValue({ linked: true, targetUserId: '@foreign:test' })
  expect(await f.run()).toBeNull()
  expect(f.db.from).not.toHaveBeenCalled()
})

it('only offers profile invitations after ownership and live connection checks', async () => {
  const f = fixture()
  const jobs = [
    { target_user_id: '@agent:test', intent_id: 'valid' },
    { target_user_id: '@foreign:test', intent_id: 'foreign' },
    { target_user_id: '@revoked:test', intent_id: 'revoked' },
  ]
  f.query.in = vi.fn(() => f.query)
  f.query.limit = vi.fn().mockResolvedValue({ data: jobs, error: null })
  f.deps.canControl.mockImplementation(async (_owner: string, target: string) =>
    target === '@foreign:test' ? null : 'managed_agent',
  )
  read.mockImplementation(async (_deps, _owner, intent) => {
    if (intent === 'revoked') throw new Error('revoked')
    return { targetUserId: '@agent:test' }
  })
  expect(await livenManagerJoinTargets(f.deps as any, f.db as any, '@owner:test')).toEqual([
    '@agent:test',
  ])
  expect(read).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'foreign')
})

it('a newly consented agent setup replaces the old active link', async () => {
  const f = fixture()
  f.deps.store.setupForTarget.mockResolvedValue({ id: 'new-setup' })
  read.mockResolvedValue({
    linked: false,
    agentSetup: true,
    autoApply: true,
    targetUserId: '@agent:test',
    tokens: { link: { ongoingUpdates: true } },
    projection: { projectionId: 'revision', featuredImage: null },
  })
  expect(await f.run()).toBe(livenSyncOperationId('new-setup', 'revision'))
  expect(f.deps.store.active).not.toHaveBeenCalled()
})
