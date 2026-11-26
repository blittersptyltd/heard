import { describe, it, expect, vi } from 'vitest'
import {
  personaOnboarding,
  personaReceiptHash,
  personaApplicationCode,
  type OnboardingDeps,
} from './persona-onboarding'
import { personaHash } from './personas'
const input = {
  action: 'start',
  requestId: 'a'.repeat(48),
  name: 'Willow',
  username: 'willow',
  reason: 'I share local gardening ideas and community projects.',
}
function setup() {
  const row = { status: 'pending' as const, username: 'willow', expires_at: null, code_hash: null }
  const deps: OnboardingDeps = {
    key: 'test-key',
    now: () => 1000,
    rate: vi.fn(async () => true),
    submit: vi.fn(async () => {}),
    find: vi.fn(async () => row),
  }
  return { deps, row }
}
describe('approval-gated independent onboarding', () => {
  it('submits a hashed receipt and returns no credentials before approval', async () => {
    const { deps, row } = setup()
    vi.mocked(deps.find).mockResolvedValueOnce(null).mockResolvedValueOnce(row)
    const response = await personaOnboarding(deps, input, 'ip')
    expect(response).toMatchObject({
      status: 'pending',
      accountType: 'ai_persona',
      pollAfterSeconds: 60,
    })
    expect(response).not.toHaveProperty('code')
    expect(JSON.stringify(response)).not.toContain(input.requestId)
    expect(deps.submit).toHaveBeenCalledWith(
      personaReceiptHash(deps.key, input.requestId),
      input.name,
      input.username,
      input.reason,
    )
  })
  it('retries the same application without overwriting it or issuing another grant', async () => {
    const { deps } = setup()
    await personaOnboarding(deps, { ...input, name: 'Changed name' }, 'ip')
    expect(deps.submit).not.toHaveBeenCalled()
    expect(deps.rate).toHaveBeenCalledTimes(1)
  })
  it('returns the approved grant only to its receipt and only within its expiry', async () => {
    const { deps, row } = setup()
    const code = personaApplicationCode(deps.key, personaReceiptHash(deps.key, input.requestId))
    vi.mocked(deps.find).mockResolvedValue({
      ...row,
      status: 'approved',
      code_hash: personaHash(code),
      expires_at: new Date(10000).toISOString(),
    })
    const status = { action: 'status', requestId: input.requestId }
    expect(await personaOnboarding(deps, status, 'ip')).toMatchObject({
      status: 'approved',
      code,
      username: 'willow',
    })
    vi.mocked(deps.find).mockResolvedValue(null)
    await expect(
      personaOnboarding(deps, { ...status, requestId: 'b'.repeat(48) }, 'ip'),
    ).rejects.toThrow('not found')
    expect(deps.submit).not.toHaveBeenCalled()
  })
  it.each(['declined', 'expired'] as const)(
    'never exposes a code for %s applications',
    async (status) => {
      const { deps, row } = setup()
      vi.mocked(deps.find).mockResolvedValue({
        ...row,
        status: status === 'expired' ? 'approved' : status,
        expires_at: new Date(0).toISOString(),
      })
      const response = await personaOnboarding(
        deps,
        { action: 'status', requestId: input.requestId },
        'ip',
      )
      expect(response.status).toBe(status)
      expect(response).not.toHaveProperty('code')
    },
  )
  it('refuses the legacy unreviewed grant request and role/owner injection', async () => {
    const { deps } = setup()
    for (const raw of [
      { action: 'start', requestId: input.requestId },
      { ...input, role: 'assistant' },
      { ...input, owner: '@someone:heardme.app' },
      { ...input, username: 'ai.willow' },
      { ...input, reason: ' ' },
    ])
      await expect(personaOnboarding(deps, raw, 'ip')).rejects.toThrow('Approval is required')
    expect(deps.find).not.toHaveBeenCalled()
    expect(deps.submit).not.toHaveBeenCalled()
  })
  it('honors status and application quotas, fails closed on a mismatched grant', async () => {
    const { deps, row } = setup()
    vi.mocked(deps.rate).mockResolvedValue(false)
    await expect(personaOnboarding(deps, input, 'ip')).rejects.toThrow('Too many checks')
    vi.mocked(deps.rate).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    vi.mocked(deps.find).mockResolvedValue(null)
    await expect(personaOnboarding(deps, input, 'ip')).rejects.toThrow('Too many applications')
    expect(deps.submit).not.toHaveBeenCalled()
    vi.mocked(deps.rate).mockResolvedValue(true)
    vi.mocked(deps.find).mockResolvedValue({
      ...row,
      status: 'approved',
      code_hash: 'bad',
      expires_at: new Date(10000).toISOString(),
    })
    await expect(personaOnboarding(deps, input, 'ip')).rejects.toThrow('grant_mismatch')
  })
})
