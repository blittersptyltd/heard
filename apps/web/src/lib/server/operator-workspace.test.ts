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
  ['report-alerts', 'moderate'],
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

it('requires evidence and a reason, takes the account from the report and audits the moderator', async () => {
  mocks.authorize.mockResolvedValue('moderator:fixture')
  const rpc = vi.fn(() => ({ throwOnError: async () => ({ data: true }) }))
  mocks.db.mockReturnValue({ rpc })
  const decision = {
    action: 'label.review',
    id: 5,
    outcome: 'accountAI',
    evidence: true,
    resolution: 'Verified account disclosure.',
  }
  for (const invalid of [
    { evidence: false },
    { resolution: ' ' },
    { actor: '@other:local' },
    { outcome: 'suspend' },
  ])
    expect((await call('moderation', { ...decision, ...invalid })).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
  expect((await call('moderation', decision)).status).toBe(200)
  expect(rpc).toHaveBeenCalledWith('review_account_label', {
    p_actor: 'moderator:fixture',
    p_id: 5,
    p_outcome: 'accountAI',
    p_note: decision.resolution,
  })
})
