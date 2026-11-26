import { describe, it, expect, vi } from 'vitest'
import { reviewPersonaApplication, type PersonaReviewDeps } from './persona-applications'
import { personaApplicationCode } from './persona-onboarding'
import { personaHash } from './personas'
const id = '11111111-1111-4111-8111-111111111111'
const setup = (): PersonaReviewDeps => ({
  key: 'key',
  receiptHash: vi.fn(async () => 'hash'),
  review: vi.fn(async () => 'approved'),
})
describe('AI persona approval', () => {
  it('uses stored receipt, trusted actor and hashed code without returning secrets', async () => {
    const deps = setup()
    const result = await reviewPersonaApplication(deps, '@admin:heardme.app', {
      id,
      action: 'approve',
    })
    expect(deps.review).toHaveBeenCalledWith(
      id,
      '@admin:heardme.app',
      'approve',
      personaHash(personaApplicationCode('key', 'hash')),
    )
    expect(result).toEqual({ message: expect.stringContaining('Approved') })
    expect(result).not.toHaveProperty('code')
  })
  it('rejects attempts to choose an owner, role or grant in the admin payload', async () => {
    const deps = setup()
    await expect(
      reviewPersonaApplication(deps, 'admin', { id, action: 'approve', role: 'operator' }),
    ).rejects.toThrow('valid application')
    expect(deps.review).not.toHaveBeenCalled()
  })
  it('does not create a grant for an unknown request or a decline', async () => {
    const deps = setup()
    vi.mocked(deps.receiptHash).mockResolvedValueOnce(null)
    await expect(
      reviewPersonaApplication(deps, 'admin', { id, action: 'approve' }),
    ).rejects.toThrow('not found')
    expect(deps.review).not.toHaveBeenCalled()
    vi.mocked(deps.review).mockResolvedValue('declined')
    expect(await reviewPersonaApplication(deps, 'admin', { id, action: 'decline' })).toEqual({
      message: expect.stringContaining('declined'),
    })
  })
})
