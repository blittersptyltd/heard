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
