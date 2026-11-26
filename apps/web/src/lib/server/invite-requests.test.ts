import { describe, expect, it, vi } from 'vitest'
import { reviewInviteRequest, type InviteReviewDeps } from './invite-requests'
import { OperatorError } from './operator'

const id = '11111111-1111-4111-8111-111111111111'
const actor = '@brad:heardme.app'
function deps(): InviteReviewDeps {
  return {
    claim: vi
      .fn()
      .mockResolvedValue({
        result: 'send',
        email: 'friend@example.com',
        code: 'secret-token',
        actor,
      }),
    finish: vi.fn().mockResolvedValue(true),
    send: vi.fn().mockResolvedValue(undefined),
  }
}
describe('invite request reviews', () => {
  it('claims a request before delivery and never returns the email token', async () => {
    const d = deps()
    const result = await reviewInviteRequest(d, actor, { id, action: 'approve' })
    expect(d.claim).toHaveBeenCalledWith(
      id,
      actor,
      'approve',
      expect.stringMatching(/^[a-f0-9]{64}$/),
      expect.any(String),
    )
    expect(d.send).toHaveBeenCalledWith('friend@example.com', 'secret-token', actor)
    expect(d.finish).toHaveBeenCalledWith(id, vi.mocked(d.claim).mock.calls[0]![4], true)
    expect(JSON.stringify(result)).not.toContain('secret-token')
  })
  it.each(['invited', 'declined'] as const)(
    'does not send again for %s requests',
    async (result) => {
      const d = deps()
      vi.mocked(d.claim).mockResolvedValue({ result })
      await reviewInviteRequest(d, actor, {
        id,
        action: result === 'declined' ? 'decline' : 'approve',
      })
      expect(d.send).not.toHaveBeenCalled()
      expect(d.finish).not.toHaveBeenCalled()
    },
  )
  it('persists an unconfirmed send as failed before reporting the retry action', async () => {
    const d = deps()
    vi.mocked(d.send).mockRejectedValue(new Error('timeout'))
    await expect(reviewInviteRequest(d, actor, { id, action: 'approve' })).rejects.toMatchObject({
      status: 503,
    })
    expect(d.finish).toHaveBeenCalledWith(id, expect.any(String), false)
  })
  it('does not send when another approval already holds the lease', async () => {
    const d = deps()
    vi.mocked(d.claim).mockRejectedValue(new OperatorError(409, 'sending'))
    await expect(reviewInviteRequest(d, actor, { id, action: 'approve' })).rejects.toMatchObject({
      status: 409,
    })
    expect(d.send).not.toHaveBeenCalled()
  })
  it('never claims success if storing the result fails or another attempt replaced it', async () => {
    const d = deps()
    vi.mocked(d.finish).mockResolvedValue(false)
    await expect(reviewInviteRequest(d, actor, { id, action: 'approve' })).rejects.toMatchObject({
      status: 409,
    })
  })
  it('rejects caller-supplied recipients and review identities', async () => {
    const d = deps()
    await expect(
      reviewInviteRequest(d, actor, { id, action: 'approve', email: 'other@example.com' }),
    ).rejects.toMatchObject({ status: 400 })
    expect(d.claim).not.toHaveBeenCalled()
  })
})
