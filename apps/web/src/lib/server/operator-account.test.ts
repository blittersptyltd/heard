import { expect, it, vi } from 'vitest'
import { lookupOperatorAccount } from './operator-deps'
it('account lookup returns only status fields, never private admin response data', async () => {
  const fetcher = vi.fn(async () =>
    Response.json({
      displayname: 'Brad',
      deactivated: false,
      admin: false,
      locked: false,
      password_hash: 'secret',
      threepids: ['private-email'],
    }),
  )
  const result = await lookupOperatorAccount(
    '@braddown:heardme.app',
    'https://matrix.heardme.app',
    'server-admin-token',
    fetcher,
  )
  expect(result).toEqual({
    userId: '@braddown:heardme.app',
    displayName: 'Brad',
    deactivated: false,
    locked: false,
    admin: false,
  })
  expect(fetcher).toHaveBeenCalledWith(
    'https://matrix.heardme.app/_synapse/admin/v2/users/%40braddown%3Aheardme.app',
    expect.objectContaining({ redirect: 'error', cache: 'no-store' }),
  )
})
it('does not claim an account is active on malformed provider output', async () => {
  await expect(
    lookupOperatorAccount(
      '@brad:heardme.app',
      'https://matrix.heardme.app',
      'token',
      vi.fn(async () => Response.json({})),
    ),
  ).rejects.toMatchObject({ status: 502 })
})
it('missing account service credentials fail closed', async () => {
  const fetcher = vi.fn()
  await expect(
    lookupOperatorAccount('@brad:heardme.app', 'https://matrix.heardme.app', undefined, fetcher),
  ).rejects.toMatchObject({ status: 503 })
  expect(fetcher).not.toHaveBeenCalled()
})

import { deactivateOperatorAccount, type AccountDeactivationDeps } from './operator-account'
const ACTOR = '@braddown:heardme.app'
const TARGET = '@salem:heardme.app'
function deactivationFixture() {
  let deactivated = false
  const deps: AccountDeactivationDeps = {
    operators: ACTOR,
    serverName: 'heardme.app',
    lookup: vi.fn(async (userId) => ({
      userId,
      displayName: 'Salem',
      deactivated,
      locked: false,
      admin: false,
    })),
    deactivate: vi.fn(async () => {
      deactivated = true
    }),
    disconnectLiven: vi.fn(async () => undefined),
    unlist: vi.fn(async () => undefined),
    audit: vi.fn(async () => undefined),
  }
  return deps
}
const request = { action: 'account.deactivate', userId: TARGET, confirmation: TARGET }
it('deactivates only the exact account, verifies state and audits completion', async () => {
  const deps = deactivationFixture()
  const result = await deactivateOperatorAccount(deps, ACTOR, request)
  expect(result.account.deactivated).toBe(true)
  expect(deps.deactivate).toHaveBeenCalledExactlyOnceWith(TARGET)
  expect(deps.lookup).toHaveBeenCalledTimes(2)
  expect(deps.disconnectLiven).toHaveBeenCalledExactlyOnceWith(TARGET)
  expect(deps.unlist).toHaveBeenCalledExactlyOnceWith(TARGET)
  expect(deps.audit).toHaveBeenLastCalledWith(ACTOR, 'account.deactivate.completed', TARGET)
})
it('rejects unauthorized callers before reading or mutating', async () => {
  const deps = deactivationFixture()
  await expect(deactivateOperatorAccount(deps, TARGET, request)).rejects.toMatchObject({
    status: 403,
  })
  expect(deps.lookup).not.toHaveBeenCalled()
})
it.each([
  ACTOR,
  '@admin:heardme.app',
  '@service:heardme.app',
  '@conduit:heardme.app',
  '@salem:elsewhere',
])('protects %s', async (userId) => {
  const deps = deactivationFixture()
  await expect(
    deactivateOperatorAccount(deps, ACTOR, { ...request, userId, confirmation: userId }),
  ).rejects.toBeDefined()
  expect(deps.deactivate).not.toHaveBeenCalled()
})
it('requires exact confirmation and rejects extra input', async () => {
  const deps = deactivationFixture()
  for (const input of [
    { ...request, confirmation: 'salem' },
    { ...request, erase: true },
  ])
    await expect(deactivateOperatorAccount(deps, ACTOR, input)).rejects.toMatchObject({
      status: 400,
    })
  expect(deps.lookup).not.toHaveBeenCalled()
})
it('rechecks server admin protection', async () => {
  const deps = deactivationFixture()
  deps.lookup = vi.fn(async (userId) => ({
    userId,
    admin: true,
    locked: false,
    deactivated: false,
    displayName: null,
  }))
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).rejects.toMatchObject({
    status: 403,
  })
  expect(deps.audit).not.toHaveBeenCalled()
})
it('fails closed if the audit request cannot be saved', async () => {
  const deps = deactivationFixture()
  deps.audit = vi.fn().mockRejectedValue(new Error('db unavailable'))
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).rejects.toThrow()
  expect(deps.deactivate).not.toHaveBeenCalled()
})
it('does not retry uncertain mutations or claim success', async () => {
  const deps = deactivationFixture()
  deps.deactivate = vi.fn().mockRejectedValue(new Error('timeout'))
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).rejects.toMatchObject({
    status: 502,
  })
  expect(deps.deactivate).toHaveBeenCalledTimes(1)
  expect(deps.unlist).not.toHaveBeenCalled()
  expect(deps.audit).toHaveBeenLastCalledWith(ACTOR, 'account.deactivate.unconfirmed', TARGET)
})
it('requires verified deactivation before unlisting', async () => {
  const deps = deactivationFixture()
  deps.deactivate = vi.fn(async () => undefined)
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).rejects.toMatchObject({
    status: 502,
  })
  expect(deps.unlist).not.toHaveBeenCalled()
})
it('retries cleanup without deactivating an already inactive account again', async () => {
  const deps = deactivationFixture()
  deps.unlist = vi
    .fn()
    .mockRejectedValueOnce(new Error('db unavailable'))
    .mockResolvedValue(undefined)
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).rejects.toMatchObject({
    status: 502,
  })
  await expect(deactivateOperatorAccount(deps, ACTOR, request)).resolves.toHaveProperty(
    'account.deactivated',
    true,
  )
  expect(deps.deactivate).toHaveBeenCalledTimes(1)
})
