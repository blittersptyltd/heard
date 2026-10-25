import { describe, it, expect, vi } from 'vitest'
import { personaOnboarding, type OnboardingDeps } from './persona-onboarding'
function setup() {
  let now = 1000
  const deps: OnboardingDeps = {
    key: 'test-key',
    now: () => now,
    encrypt: (s) => s,
    decrypt: (s) => s,
    rate: vi.fn(async () => true),
    send: vi.fn(async () => {}),
    issue: vi.fn(async () => {}),
  }
  return {
    deps,
    expire: () => {
      now += 600001
    },
  }
}
describe('self-service onboarding', () => {
  it('requires email proof and issues the same grant on retry', async () => {
    const { deps } = setup()
    const result = await personaOnboarding(
      deps,
      { action: 'start', email: 'agent@example.com' },
      'ip',
    )
    const code = vi.mocked(deps.send).mock.calls[0]![1]
    await expect(
      personaOnboarding(
        deps,
        {
          action: 'verify',
          challenge: result.challenge,
          code: '00000000' === code ? '11111111' : '00000000',
        },
        'ip',
      ),
    ).rejects.toThrow('Incorrect')
    expect(deps.issue).not.toHaveBeenCalled()
    const input = { action: 'verify', challenge: result.challenge, code }
    const first = await personaOnboarding(deps, input, 'ip')
    expect(await personaOnboarding(deps, input, 'ip')).toEqual(first)
    expect(first.code).toMatch(/^[a-f0-9]{48}$/)
  })
  it('rejects expired verification and throttles sends', async () => {
    const { deps, expire } = setup()
    const result = await personaOnboarding(
      deps,
      { action: 'start', email: 'agent@example.com' },
      'ip',
    )
    expire()
    await expect(
      personaOnboarding(
        deps,
        {
          action: 'verify',
          challenge: result.challenge,
          code: vi.mocked(deps.send).mock.calls[0]![1],
        },
        'ip',
      ),
    ).rejects.toThrow('expired')
    vi.mocked(deps.rate).mockResolvedValue(false)
    await expect(
      personaOnboarding(deps, { action: 'start', email: 'agent@example.com' }, 'ip'),
    ).rejects.toThrow('Too many')
    expect(deps.send).toHaveBeenCalledTimes(1)
  })
  it('rejects malformed verification', async () => {
    const { deps } = setup()
    await expect(
      personaOnboarding(deps, { action: 'verify', challenge: 'bad', code: '12345678' }, 'ip'),
    ).rejects.toThrow('Invalid')
    expect(deps.issue).not.toHaveBeenCalled()
  })
})
