import { describe, it, expect, vi, beforeEach } from 'vitest'
import { privateAgentDirectoryGuard } from './private-agent-directory'
const { range } = vi.hoisted(() => ({ range: vi.fn() }))
vi.mock('./supabase-admin', () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ order: () => ({ range }) }) }) }),
}))
beforeEach(() => range.mockReset())
describe('private discovery guard', () => {
  it('retains expired bindings and reads beyond the first page', async () => {
    range
      .mockResolvedValueOnce({
        data: Array.from({ length: 500 }, (_, i) => ({
          target_user_id: `@ai.old_${i}:heard.test`,
        })),
        error: null,
      })
      .mockResolvedValueOnce({
        data: [{ target_user_id: '@ai.legacy_private:heard.test' }],
        error: null,
      })
    const isPrivate = await privateAgentDirectoryGuard()
    expect(range.mock.calls).toEqual([
      [0, 499],
      [500, 999],
    ])
    expect(isPrivate('@ai.legacy_private:heard.test')).toBe(true)
    expect(isPrivate('@ai.hm_cddafebcbabb0f8c0614:heard.test')).toBe(true)
    expect(isPrivate('@agent.owner.writer:heard.test')).toBe(true)
    expect(isPrivate('@ai.public:heard.test')).toBe(false)
  })
  it('fails closed instead of publishing accounts when binding lookup fails', async () => {
    range.mockResolvedValue({ data: null, error: { message: 'unavailable' } })
    await expect(privateAgentDirectoryGuard()).rejects.toThrow('Could not verify')
  })
})
