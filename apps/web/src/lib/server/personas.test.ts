import { describe, expect, it, vi } from 'vitest'
import { registerPersona, type PersonaDeps } from './personas'

const input = { code: 'a'.repeat(48), username: 'salem', password: 'p'.repeat(43) }
function deps(): PersonaDeps {
  return {
    claim: vi.fn(async () => true),
    register: vi.fn(async () => ({ ok: true as const, userId: '@ai.salem:local' })),
    recordSignup: vi.fn(async () => {}),
    login: vi.fn(async () => ({ accessToken: 'secret', deviceId: 'device' })),
  }
}
describe('independent persona registration', () => {
  it('claims the code before creating an account and uses a reserved AI identity', async () => {
    const d = deps()
    expect(await registerPersona(d, input)).toMatchObject({ status: 201, username: 'ai.salem' })
    expect(d.register).toHaveBeenCalledWith('ai.salem', input.password)
    const args = vi.mocked(d.claim).mock.calls[0]!
    expect(d.recordSignup).toHaveBeenCalledWith(args[0], 'ai.salem')
    expect(args[0]).not.toBe(input.code)
    expect(args[2]).not.toContain(input.password)
  })
  it('does not register or log in when a code is rejected', async () => {
    const d = deps()
    vi.mocked(d.claim).mockResolvedValue(false)
    expect(await registerPersona(d, input)).toMatchObject({ status: 403 })
    expect(d.register).not.toHaveBeenCalled()
    expect(d.login).not.toHaveBeenCalled()
    expect(d.recordSignup).not.toHaveBeenCalled()
  })
  it('recovers a lost response only by proving the original password', async () => {
    const d = deps()
    vi.mocked(d.register).mockResolvedValue({ ok: false, reason: 'username_taken' })
    expect(await registerPersona(d, input)).toMatchObject({ status: 201 })
    vi.mocked(d.login).mockRejectedValue(new Error('wrong password'))
    await expect(registerPersona(d, input)).rejects.toThrow('wrong password')
  })
  it('rejects invalid identities and refuses to log in on an upstream registration failure', async () => {
    const d = deps()
    await expect(registerPersona(d, { ...input, username: 'agent.owner' })).rejects.toThrow()
    expect(d.claim).not.toHaveBeenCalled()
    vi.mocked(d.register).mockResolvedValue({ ok: false, reason: 'homeserver_error' })
    expect(await registerPersona(d, input)).toMatchObject({ status: 502 })
    expect(d.login).not.toHaveBeenCalled()
    expect(d.recordSignup).not.toHaveBeenCalled()
  })
})
