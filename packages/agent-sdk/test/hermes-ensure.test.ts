import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { directChatBinding, ensureDirectChat } from '../src/hermes-ensure.js'
const pair = vi.hoisted(() => vi.fn())
vi.mock('../src/hermes-pairing.js', async (load) => ({
  ...(await load<typeof import('../src/hermes-pairing.js')>()),
  pairHermes: pair,
}))
vi.mock('../src/hermes-native-client.js', () => ({ HermesNativeClient: class {} }))
let root: string
const input = {
  socialUserId: '@ai.summer:example.test',
  owner: '@manager:example.test',
  name: 'Summer · Direct Chat',
}
async function fixture(profile = 'summer', overrides = {}) {
  const home = join(root, 'profiles', profile)
  const storage = join(home, 'heard/storage')
  await mkdir(storage, { recursive: true })
  await writeFile(join(home, 'config.yaml'), '')
  await writeFile(
    join(storage, 'persona.json'),
    JSON.stringify({
      userId: input.socialUserId,
      accessToken: 'private-token',
      homeserverUrl: 'https://matrix.example.test',
    }),
  )
  await writeFile(
    join(storage, 'hermes-social.json'),
    JSON.stringify({
      userId: input.socialUserId,
      owner: input.owner,
      profile,
      home,
      source: '/source',
      python: '/python',
      appUrl: 'https://heardme.app',
      ...overrides,
    }),
  )
  return { home, storage }
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'heard-ensure-'))
  pair.mockReset().mockResolvedValue({ status: 'awaiting_admin_approval' })
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ user_id: input.socialUserId }) }),
  )
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})
it('matches the exact account and saved profile, not a display name', async () => {
  await fixture('actual-profile')
  const matches = await directChatBinding(input, root)
  expect(matches).toHaveLength(1)
  expect(matches[0]?.profile).toBe('actual-profile')
  expect(
    await directChatBinding({ ...input, socialUserId: '@ai.other:example.test' }, root),
  ).toEqual([])
})
it('stops on ambiguous public identity bindings before contacting Heard', async () => {
  await fixture('one')
  await fixture('two')
  expect(await ensureDirectChat(input, { root, privateRoot: join(root, 'private') })).toMatchObject(
    { status: 'ambiguous_binding' },
  )
  expect(fetch).not.toHaveBeenCalled()
  expect(pair).not.toHaveBeenCalled()
})
it('refuses a changed manager and does not expose account secrets', async () => {
  await fixture('summer', { owner: '@other:example.test' })
  await expect(directChatBinding(input, root)).rejects.toThrow('does not match')
  expect(pair).not.toHaveBeenCalled()
})
it('uses explicit separate private storage even when social storage is inherited', async () => {
  const { storage } = await fixture()
  vi.stubEnv('HEARD_AGENT_STORAGE', storage)
  const result = await ensureDirectChat(input, { root, privateRoot: join(root, 'private') })
  expect(JSON.stringify(result)).not.toContain('private-token')
  const args = pair.mock.calls[0]![0] as string[]
  expect(args[args.indexOf('--storage') + 1]).toContain(join(root, 'private'))
  expect(result).toMatchObject({ messagingVerified: false, profile: 'summer' })
  expect(result).toMatchObject({ resume: { command: process.execPath } })
  expect(JSON.stringify(result)).toContain('bin/heard-hermes.js')
})
it('does not pair if server authentication identifies another account', async () => {
  await fixture()
  vi.mocked(fetch).mockResolvedValue({
    ok: true,
    json: async () => ({ user_id: '@ai.other:example.test' }),
  } as Response)
  await expect(
    ensureDirectChat(input, { root, privateRoot: join(root, 'private') }),
  ).rejects.toThrow('verify the existing public account')
  expect(pair).not.toHaveBeenCalled()
})
