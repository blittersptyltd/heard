import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerPrivateHermes } from '../src/hermes-registration.js'
import type { HermesConnection } from '../src/hermes-pairing.js'

let storage: string
let connection: HermesConnection
let now: number
const request = vi.fn()
const deps = { now: () => now, request }
beforeEach(async () => {
  request.mockReset()
  now = 1_000_000
  storage = await mkdtemp(join(tmpdir(), 'heard-private-'))
  connection = {
    version: 1,
    profile: 'summer',
    home: '/home/test/.hermes/profiles/summer',
    source: '/source',
    python: '/python',
    storage,
    owner: '@manager:example.test',
    name: 'Summer · Direct Chat',
    computer: 'Test',
    username: 'hm_0123456789abcdef0123',
    appUrl: 'https://example.test',
    socialUserId: '@ai.summer:example.test',
  }
})
afterEach(async () => {
  await rm(storage, { recursive: true, force: true })
})

it('submits one private approval, returns an actionable status without receipt secrets, and respects cooldown', async () => {
  request.mockResolvedValue({ status: 'pending', username: 'hm_0123456789abcdef0123' })
  const first = await registerPrivateHermes(connection, deps)
  const receipt = JSON.parse(await readFile(join(storage, 'hermes-registration.json'), 'utf8'))
  expect(first).toMatchObject({
    status: 'awaiting_admin_approval',
    applicationSubmitted: true,
    approvalUrl: 'https://example.test/operator',
    reference: 'hm_0123456789abcdef0123',
  })
  expect(JSON.stringify(first)).not.toContain(receipt.requestId)
  expect(request.mock.calls[0]![2]).toMatchObject({ action: 'start', name: 'Summer · Direct Chat' })
  expect(request.mock.calls[0]![2].reason).toContain('not a new public persona')
  await registerPrivateHermes(connection, deps)
  expect(request).toHaveBeenCalledTimes(1)
  now += 60_000
  await registerPrivateHermes(connection, deps)
  expect(request.mock.calls[1]![2]).toEqual({ action: 'status', requestId: receipt.requestId })
  expect((await stat(join(storage, 'hermes-registration.json'))).mode & 0o777).toBe(0o600)
})

it('replays uncertain application delivery with the same receipt', async () => {
  request
    .mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValue({ status: 'pending', username: 'hm_0123456789abcdef0123' })
  await expect(registerPrivateHermes(connection, deps)).rejects.toThrow('timeout')
  now += 60_000
  await registerPrivateHermes(connection, deps)
  expect(request.mock.calls[1]![2]).toEqual(request.mock.calls[0]![2])
})

it('retries uncertain registration with the same username, password and approved grant', async () => {
  request
    .mockResolvedValueOnce({
      status: 'approved',
      username: 'hm_0123456789abcdef0123',
      code: 'a'.repeat(48),
    })
    .mockRejectedValueOnce(new Error('timeout'))
  await expect(registerPrivateHermes(connection, deps)).rejects.toThrow('timeout')
  request.mockResolvedValue({
    userId: '@ai.hm_0123456789abcdef0123:example.test',
    accessToken: 'secret',
    deviceId: 'device',
    homeserverUrl: 'https://matrix.example.test',
  })
  expect(await registerPrivateHermes(connection, deps)).toMatchObject({
    status: 'private_identity_created',
  })
  expect(request.mock.calls[2]).toEqual(request.mock.calls[1])
  await registerPrivateHermes(connection, deps)
  expect(request).toHaveBeenCalledTimes(3)
  const account = JSON.parse(await readFile(join(storage, 'persona.json'), 'utf8'))
  expect(account.code).toBeUndefined()
})

it('does not register declined applications or mismatched approvals', async () => {
  request.mockResolvedValue({ status: 'declined', username: 'hm_0123456789abcdef0123' })
  expect(await registerPrivateHermes(connection, deps)).toMatchObject({ status: 'declined' })
  now += 60_000
  await registerPrivateHermes(connection, deps)
  expect(request).toHaveBeenCalledTimes(1)
  await rm(join(storage, 'hermes-registration.json'))
  request.mockResolvedValue({ status: 'approved', username: 'other', code: 'a'.repeat(48) })
  await expect(registerPrivateHermes(connection, deps)).rejects.toThrow('username mismatch')
})

it('refuses to reuse public account credentials as a private identity', async () => {
  await writeFile(
    join(storage, 'persona.json'),
    JSON.stringify({
      username: 'ai.summer',
      password: 'keep',
      userId: '@ai.summer:example.test',
      accessToken: 'secret',
    }),
  )
  await expect(registerPrivateHermes(connection, deps)).rejects.toThrow('identity mismatch')
  expect(request).not.toHaveBeenCalled()
})
