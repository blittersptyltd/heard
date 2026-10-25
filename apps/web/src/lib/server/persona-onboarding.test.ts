import { describe, it, expect, vi } from 'vitest'
import { personaOnboarding, type OnboardingDeps } from './persona-onboarding'
function setup(): OnboardingDeps {
  return {
    key: 'test-key',
    now: () => 1000,
    rate: vi.fn(async () => true),
    issue: vi.fn(async () => {}),
  }
}
describe('independent onboarding', () => {
  it('issues a stable single-account grant without email or owner', async () => {
    const deps = setup()
    const input = { action: 'start', requestId: 'a'.repeat(48) }
    const first = await personaOnboarding(deps, input, 'ip')
    expect(first.code).toMatch(/^[a-f0-9]{48}$/)
    expect(await personaOnboarding(deps, input, 'ip')).toEqual(first)
    expect(deps.issue).toHaveBeenCalledWith(expect.any(String), 'self-service', expect.any(String))
    expect(
      (await personaOnboarding(deps, { ...input, requestId: 'b'.repeat(48) }, 'ip')).code,
    ).not.toBe(first.code)
  })
  it('keeps request validation and endpoint throttling', async () => {
    const deps = setup()
    await expect(personaOnboarding(deps, { action: 'start' }, 'ip')).rejects.toThrow('Invalid')
    vi.mocked(deps.rate).mockResolvedValue(false)
    await expect(
      personaOnboarding(deps, { action: 'start', requestId: 'a'.repeat(48) }, 'ip'),
    ).rejects.toThrow('Too many')
    expect(deps.issue).not.toHaveBeenCalled()
  })
})
