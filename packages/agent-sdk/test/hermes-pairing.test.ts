import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { pathToFileURL } from 'node:url'
import {
  connectionEnvironment,
  discoverHermesProfiles,
  pairHermes,
  readHermesConnection,
  type HermesConnection,
} from '../src/hermes-pairing.js'

const mocks = vi.hoisted(() => ({
  probe: vi.fn(),
  botSession: vi.fn(),
  close: vi.fn(),
  spawn: vi.fn(),
  register: vi.fn(),
}))
vi.mock('../src/hermes-native-client.js', () => ({
  HermesNativeClient: class {
    probe = mocks.probe
    botSession = mocks.botSession
    close = mocks.close
  },
}))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('../src/hermes-registration.js', () => ({ registerPrivateHermes: mocks.register }))
let root: string
let source: string
let storage: string
let args: string[]
function binding(connection: HermesConnection) {
  return {
    ownerUserId: connection.owner,
    roomId: '!private:example.test',
    sessionId: 'bot',
    profile: connection.profile,
    gatewayUrl: pathToFileURL(connection.home).href,
    activatedAt: 1,
  }
}
beforeEach(async () => {
  vi.clearAllMocks()
  mocks.probe.mockResolvedValue(undefined)
  mocks.botSession.mockResolvedValue('bot')
  mocks.register.mockResolvedValue({ status: 'private_identity_created' })
  root = await mkdtemp(join(tmpdir(), 'heard-pairing-'))
  source = join(root, 'source')
  storage = join(root, 'private')
  await mkdir(join(source, 'hermes_cli'), { recursive: true })
  await mkdir(join(source, '.venv', 'bin'), { recursive: true })
  await symlink(process.execPath, join(source, '.venv', 'bin', 'python'))
  await writeFile(join(root, 'config.yaml'), '')
  args = [
    '--root',
    root,
    '--profile',
    'default',
    '--owner',
    '@manager:example.test',
    '--name',
    'Steve',
    '--computer',
    'Office Mac Studio',
    '--source',
    source,
    '--storage',
    storage,
  ]
  mocks.spawn.mockImplementation((_exec, argv, options) => {
    const child = new EventEmitter()
    void (async () => {
      const connection = await readHermesConnection(join(storage, 'hermes-connection.json'))
      if (argv[0].endsWith('heard-register.js'))
        await writeFile(join(storage, 'persona.json'), '{}')
      else
        await writeFile(join(storage, 'hermes-control.json'), JSON.stringify(binding(connection)))
      expect(options.env.HEARD_HERMES_PROFILE).toBe('default')
      child.emit('exit', 0)
    })().catch((error) => child.emit('error', error))
    return child
  })
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

it('discovers default and real named profiles but ignores empty/log-only directories', async () => {
  await mkdir(join(root, 'profiles', 'research'), { recursive: true })
  await writeFile(join(root, 'profiles', 'research', 'SOUL.md'), 'private content is not read')
  await mkdir(join(root, 'profiles', 'logs-only'), { recursive: true })
  expect((await discoverHermesProfiles(root)).map((p) => p.profile)).toEqual([
    'default',
    'research',
  ])
})
it('never infers a profile from the bot name or falls back to default', async () => {
  await expect(
    pairHermes(args.map((value) => (value === 'default' ? 'Steve' : value))),
  ).rejects.toThrow('No default profile was selected')
  expect(mocks.probe).not.toHaveBeenCalled()
  expect(mocks.spawn).not.toHaveBeenCalled()
})
it('probes before registration, saves private configuration and reuses the invitation', async () => {
  await pairHermes(args)
  const connection = await readHermesConnection(join(storage, 'hermes-connection.json'))
  expect(connection.name).toBe('Steve')
  expect(connection.computer).toBe('Office Mac Studio')
  expect(connection.python).toBe(join(source, '.venv', 'bin', 'python'))
  expect((await stat(join(storage, 'hermes-connection.json'))).mode & 0o777).toBe(0o600)
  expect((await stat(storage)).mode & 0o777).toBe(0o700)
  expect(mocks.probe.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.spawn.mock.invocationCallOrder[0]!,
  )
  await pairHermes(args)
  expect(mocks.spawn).toHaveBeenCalledTimes(1)
})
it('does not create credentials or invitations when Hermes is unavailable', async () => {
  mocks.probe.mockRejectedValueOnce(new Error('offline'))
  await expect(pairHermes(args)).rejects.toThrow('offline')
  expect(mocks.spawn).not.toHaveBeenCalled()
  await expect(readFile(join(storage, 'hermes-connection.json'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
  expect(mocks.close).toHaveBeenCalled()
})
it('preserves interrupted setup and refuses changed managers', async () => {
  await pairHermes(args)
  await writeFile(join(storage, 'hermes-control.json'), JSON.stringify({ setupPending: true }))
  await expect(pairHermes(args)).rejects.toThrow('Pairing was interrupted')
  await expect(
    pairHermes(
      args.map((value) => (value === '@manager:example.test' ? '@other:example.test' : value)),
    ),
  ).rejects.toThrow('never overwrites')
  expect(mocks.spawn).toHaveBeenCalledTimes(1)
})
it('resumes registration failures using the same saved identity', async () => {
  mocks.register.mockRejectedValueOnce(new Error('Registration unavailable'))
  await expect(pairHermes(args)).rejects.toThrow('Registration unavailable')
  const first = await readHermesConnection(join(storage, 'hermes-connection.json'))
  await pairHermes(args)
  expect((await readHermesConnection(join(storage, 'hermes-connection.json'))).username).toBe(
    first.username,
  )
})
it('returns pending approval without creating an invitation and resumes the same identity', async () => {
  mocks.register.mockResolvedValueOnce({
    status: 'awaiting_admin_approval',
    applicationSubmitted: true,
  })
  const result = await pairHermes(args, { quiet: true })
  expect(result).toMatchObject({
    status: 'awaiting_admin_approval',
    safeToCreateAnotherConnection: false,
  })
  expect(result).not.toHaveProperty('invitationUrl')
  expect(mocks.spawn).not.toHaveBeenCalled()
  const first = await readHermesConnection(join(storage, 'hermes-connection.json'))
  await pairHermes(args, { quiet: true })
  expect(mocks.register.mock.calls[1]![0].username).toBe(first.username)
  expect(mocks.spawn).toHaveBeenCalledTimes(1)
})
it('refuses legacy social storage and never falls back from an explicit invalid source', async () => {
  await expect(
    pairHermes(args.map((value) => (value === source ? join(root, 'missing') : value))),
  ).rejects.toThrow('Hermes source not found')
  await writeFile(join(storage, 'persona.json'), '{"existing":"keep"}')
  await expect(pairHermes(args)).rejects.toThrow('Existing Heard storage found')
  expect(await readFile(join(storage, 'persona.json'), 'utf8')).toContain('keep')
  expect(mocks.spawn).not.toHaveBeenCalled()
})
it('clears inherited social tokens and password login flags', async () => {
  await pairHermes(args)
  const env = connectionEnvironment(
    await readHermesConnection(join(storage, 'hermes-connection.json')),
    {
      PATH: '/bin',
      HEARD_AGENT_TOKEN: 'secret',
      HEARD_PASSWORD: 'secret',
      HEARD_CONNECT_EXISTING: 'true',
      HEARD_HERMES_HOME: '/wrong',
    },
  )
  expect(env).not.toHaveProperty('HEARD_AGENT_TOKEN')
  expect(env).not.toHaveProperty('HEARD_PASSWORD')
  expect(env).not.toHaveProperty('HEARD_CONNECT_EXISTING')
  expect(env.HEARD_HERMES_HOME).toBe(root)
})

it('preserves an explicit mirror opt-out while leaving unspecified connections on the native default', async () => {
  await pairHermes(args)
  const connection = await readHermesConnection(join(storage, 'hermes-connection.json'))
  expect(connectionEnvironment(connection, {})).not.toHaveProperty('HEARD_HERMES_DESKTOP_SYNC')
  expect(connectionEnvironment({ ...connection, syncDesktopMessages: false }, {})).toHaveProperty(
    'HEARD_HERMES_DESKTOP_SYNC',
    '0',
  )
  expect(connectionEnvironment({ ...connection, syncDesktopMessages: true }, {})).toHaveProperty(
    'HEARD_HERMES_DESKTOP_SYNC',
    '1',
  )
})

it('detects the model in the selected Hermes home and can override it on resume', async () => {
  const config = join(root, 'config.yaml')
  await writeFile(
    config,
    'model:\n  provider: custom\n  base_url: http://127.0.0.1:11434/v1\n  context_length: 65536\n',
  )
  const first = await pairHermes(args)
  expect(first.modelProfile).toBe('local-small')
  const path = join(storage, 'hermes-connection.json')
  const original = await readHermesConnection(path)
  expect((await pairHermes([...args, '--model-mode', 'standard'])).modelProfile).toBe('standard')
  expect((await pairHermes(args)).modelProfile).toBe('standard')
  expect((await readHermesConnection(path)).username).toBe(original.username)
  expect((await pairHermes([...args, '--model-mode', 'auto'])).modelProfile).toBe('local-small')
  await writeFile(config, 'model: {provider: anthropic, default: claude}\n')
  expect((await pairHermes(args)).modelProfile).toBe('standard')
  expect(mocks.spawn).toHaveBeenCalledTimes(1)
})
