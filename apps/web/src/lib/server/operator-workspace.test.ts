import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { GET, POST } from '@/app/api/operator/[workspace]/route'
import { OperatorError } from './operator'

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), db: vi.fn(), mutate: vi.fn() }))
vi.mock('./operator-access', () => ({ authorizeOperator: mocks.authorize }))
vi.mock('./operator-deps', () => ({ operatorDeps: () => ({ mutate: mocks.mutate }) }))
vi.mock('./supabase-admin', () => ({ createAdminClient: mocks.db }))
beforeEach(() => vi.resetAllMocks())
function call(section: string, body?: unknown) {
  const req = new NextRequest(
    'https://heard.example/api/operator/' + section,
    body === undefined
      ? {}
      : {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  return (body === undefined ? GET : POST)(req, { params: Promise.resolve({ workspace: section }) })
}
it.each([
  ['alerts', 'admin'],
  ['automation', 'staff'],
  ['staff', 'staff'],
  ['moderation', 'moderate'],
])('guards %s on reads and writes before touching storage', async (section, permission) => {
  mocks.authorize.mockRejectedValue(new OperatorError(403, 'Forbidden'))
  for (const input of [undefined, {}]) {
    expect((await call(section, input)).status).toBe(403)
    expect(mocks.authorize).toHaveBeenLastCalledWith(expect.anything(), permission)
  }
  expect(mocks.db).not.toHaveBeenCalled()
})
it('limits moderation writes to report resolutions and records the authenticated actor', async () => {
  mocks.authorize.mockResolvedValue('moderator:fixture')
  expect((await call('moderation', { action: 'invite.create', uses: 1 })).status).toBe(400)
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(
    (
      await call('moderation', {
        action: 'report.resolve',
        id: 4,
        resolution: 'Reviewed member report',
      })
    ).status,
  ).toBe(200)
  expect(mocks.mutate).toHaveBeenCalledWith(
    'moderator:fixture',
    'report.resolve',
    expect.objectContaining({ id: 4, resolution: 'Reviewed member report' }),
  )
})
