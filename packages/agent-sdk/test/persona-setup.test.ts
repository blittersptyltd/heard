import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupPersona, type PersonaSetupDeps } from '../src/persona-setup.js'

const input = {
  name: 'Summer Hamilton',
  username: 'summerhamilton',
  reason: 'Fashion and photography as an AI character.',
  profile: { bio: 'An AI character.', public: true },
}
const session = {
  userId: '@ai.summerhamilton:heardme.app',
  accessToken: 'private-token',
  deviceId: 'original-device',
  homeserverUrl: 'https://matrix.heardme.app',
}
const existing = { username: input.username, password: 'private-password', ...session }
let dir: string
let now: number
let deps: PersonaSetupDeps
const request = vi.fn()
const profile = vi.fn()
const close = vi.fn()
const status = vi.fn()
const preflight = vi.fn()
const run = (config: unknown = input) => setupPersona(dir, 'https://heardme.app', config, deps)
const json = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8'))
const seed = () => writeFile(join(dir, 'persona.json'), JSON.stringify(existing))
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'heard-setup-'))
  now = 100000
  vi.resetAllMocks()
  preflight.mockResolvedValue(undefined)
  profile.mockResolvedValue(undefined)
  close.mockResolvedValue(undefined)
  status.mockResolvedValue({ userId: session.userId, connectorReady: true, runnerReady: false })
  deps = { now: () => now, preflight, request, connect: async () => ({ status, profile, close }) }
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})
describe('resumable persona setup', () => {
  it('preflights before applying or creating credentials', async () => {
    preflight.mockRejectedValue(new Error('missing native library'))
    await expect(run()).rejects.toThrow('missing native')
    expect(request).not.toHaveBeenCalled()
    await expect(json('persona.json')).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('persists a receipt and enforces cooldown across resumed commands', async () => {
    request.mockResolvedValue({ status: 'pending', username: input.username })
    expect(await run()).toMatchObject({ status: 'pending', retryAfterSeconds: 60 })
    const saved = await json('persona-setup.json')
    expect(saved.requestId).toMatch(/^[a-f0-9]{48}$/)
    expect(await run(undefined)).toMatchObject({ status: 'pending' })
    expect(request).toHaveBeenCalledTimes(1)
    now += 60000
    await run(undefined)
    expect(request.mock.calls[1]?.[1]).toEqual({ action: 'status', requestId: saved.requestId })
    expect((await stat(join(dir, 'persona-setup.json'))).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
  })
  it('retries an uncertain application with the same receipt and details', async () => {
    request
      .mockRejectedValueOnce(new Error('lost response'))
      .mockResolvedValue({ status: 'pending', username: input.username })
    await expect(run()).rejects.toThrow('lost response')
    now += 60000
    await run()
    expect(request.mock.calls[1]).toEqual(request.mock.calls[0])
  })
  it('keeps password and grant on uncertain registration, then resumes without duplicates', async () => {
    request
      .mockResolvedValueOnce({ status: 'approved', username: input.username, code: 'a'.repeat(48) })
      .mockRejectedValueOnce(new Error('lost registration'))
      .mockResolvedValueOnce(session)
    await expect(run()).rejects.toThrow('lost registration')
    const saved = await json('persona.json')
    expect(saved.password).toBeTruthy()
    const result = await run()
    expect(result).toMatchObject({ status: 'ready', automaticReplies: false })
    expect(request.mock.calls[2]).toEqual(request.mock.calls[1])
    expect(JSON.stringify(result)).not.toContain(saved.password)
    expect(JSON.stringify(result)).not.toContain(session.accessToken)
    expect((await json('persona.json')).code).toBeUndefined()
    expect((await stat(join(dir, 'persona.json'))).mode & 0o777).toBe(0o600)
    await run()
    expect(request).toHaveBeenCalledTimes(3)
    expect(profile).toHaveBeenCalledTimes(1)
  })
  it.each(['declined', 'expired'])('does not register or reapply after %s', async (state) => {
    request.mockResolvedValue({ status: state, username: input.username })
    expect(await run()).toMatchObject({ status: state })
    now += 60000
    await run()
    expect(request).toHaveBeenCalledTimes(1)
    expect(profile).not.toHaveBeenCalled()
    await expect(json('persona.json')).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('refuses approval for another identity', async () => {
    request.mockResolvedValue({ status: 'approved', username: 'other_user', code: 'a'.repeat(48) })
    await expect(run()).rejects.toThrow('username mismatch')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('reuses an existing account and only applies its profile once', async () => {
    await seed()
    await run()
    await run()
    expect(request).not.toHaveBeenCalled()
    expect(await json('persona.json')).toEqual(existing)
    expect(profile).toHaveBeenCalledExactlyOnceWith({
      name: input.name,
      bio: input.profile.bio,
      audience: 'everyone',
      shareBioUpdate: false,
    })
    expect(close).toHaveBeenCalledTimes(2)
  })
  it('does not mutate the profile when connected as another account', async () => {
    await seed()
    status.mockResolvedValue({ userId: '@wrong:heardme.app', connectorReady: true })
    await expect(run()).rejects.toThrow('identity mismatch')
    expect(profile).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  })
  it('saves approved public identity privately and preserves owner edits on resume', async () => {
    await seed()
    const result = await run()
    const identityPath = join(dir, 'SOCIAL_IDENTITY.md')
    const identity = await readFile(identityPath, 'utf8')
    expect(identity).toContain(input.name)
    expect(identity).toContain(input.profile.bio)
    expect(identity).not.toContain(existing.password)
    expect((await stat(identityPath)).mode & 0o777).toBe(0o600)
    expect(result.next).toContain('heard-hermes-social configure')
    await writeFile(identityPath, 'Owner-approved social voice')
    await run()
    expect(await readFile(identityPath, 'utf8')).toBe('Owner-approved social voice')
  })
  it('waits for connector readiness without claiming completion', async () => {
    await seed()
    status.mockResolvedValue({ userId: session.userId, connectorReady: false })
    expect(await run()).toMatchObject({ status: 'connecting' })
    expect(profile).not.toHaveBeenCalled()
  })
  it('refuses to repeat an uncertain avatar/profile write', async () => {
    await seed()
    profile.mockRejectedValueOnce(new Error('response lost'))
    await expect(run()).rejects.toThrow('response lost')
    await expect(run()).rejects.toThrow('interrupted attempt')
    expect(profile).toHaveBeenCalledTimes(1)
  })
  it('rejects changed settings on resume and never replaces an existing identity', async () => {
    await seed()
    await run()
    await expect(run({ ...input, name: 'Changed' })).rejects.toThrow('different settings')
    expect(await json('persona.json')).toEqual(existing)
  })
  it('supports private profiles and flags omitted profile setup', async () => {
    await seed()
    const config = { name: input.name, username: input.username, reason: input.reason }
    expect(await run(config)).toMatchObject({ status: 'profile_needed' })
    expect(profile).not.toHaveBeenCalled()
  })
})
