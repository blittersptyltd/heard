import { mkdtemp, readFile, stat, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  configureGrokBot,
  grokBotService,
  grokBotStatus,
  readGrokBotAccount,
  readGrokBotConfig,
  writeGrokBotService,
} from '../src/grokbot-setup.js'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})
async function directory() {
  const dir = await mkdtemp(join(tmpdir(), 'heard-grok-setup-'))
  dirs.push(dir)
  return dir
}
const configuration = {
  webhookUrl: 'https://routine.example/webhook',
  senderKey: 'private-test-sender-key',
}

it('requires the existing account, preserves it and stores sender credentials privately', async () => {
  const dir = await directory()
  await expect(configureGrokBot(dir, configuration)).rejects.toThrow('existing persona storage')
  const account = JSON.stringify({
    accessToken: 'saved-account-token',
    homeserverUrl: 'https://matrix.example',
    userId: '@existing:example',
  })
  await writeFile(join(dir, 'persona.json'), account)
  await writeFile(join(dir, 'SOUL.md'), 'Existing personality')
  const result = await configureGrokBot(dir, configuration)
  expect(JSON.stringify(result)).not.toContain(configuration.senderKey)
  expect(await readGrokBotConfig(dir)).toEqual(configuration)
  expect((await stat(join(dir, 'grokbot.json'))).mode & 0o777).toBe(0o600)
  expect(await readFile(join(dir, 'persona.json'), 'utf8')).toBe(account)
  expect(await readFile(join(dir, 'SOUL.md'), 'utf8')).toBe('Existing personality')
  expect((await readGrokBotAccount(dir)).accessToken).toBe('saved-account-token')
  await expect(
    configureGrokBot(dir, { ...configuration, senderKey: 'bad\nsecret' }),
  ).rejects.toThrow('Invalid routine configuration')
  expect(await readGrokBotConfig(dir)).toEqual(configuration)
})

it('reports missing owner connection separately from an inactive connector', async () => {
  const dir = await directory()
  expect(await grokBotStatus(dir)).toMatchObject({
    state: 'needs_owner_connection',
    runnerReady: false,
  })
  await writeFile(join(dir, 'grokbot.json'), JSON.stringify(configuration))
  expect(await grokBotStatus(dir)).toMatchObject({ state: 'not_running', runnerReady: false })
})

it('isolates services by storage, quotes paths and excludes unrelated secrets', async () => {
  const dir = await directory()
  const service = grokBotService(
    '/home/agent/Kirra 100%/keys',
    '/opt/node/bin/node',
    '/opt/heard/bin/heard-grokbot.js',
    {
      HEARD_SOUL_PATH: '/home/agent/Kirra soul.md',
      UNRELATED_SECRET: 'never-copy-me',
      HEARD_AGENT_TOKEN: 'never-copy-token',
    },
  )
  expect(service.name).toBe(
    grokBotService('/home/agent/Kirra 100%/keys', '/other/node', '/other/entry', {}).name,
  )
  expect(service.name).not.toBe(
    grokBotService('/home/agent/Tilly/keys', '/opt/node', '/entry', {}).name,
  )
  expect(service.content).toContain('Kirra 100%%/keys')
  expect(service.content).toContain('HEARD_SOUL_PATH=/home/agent/Kirra soul.md')
  expect(service.content).not.toContain('never-copy')
  expect(service.content).toContain('WorkingDirectory=/home/agent/Kirra 100%%/keys\n')
  expect(service.content).toContain('Restart=on-failure')
  expect(() => grokBotService('/keys', '/node\nExecStart=evil', '/entry', {})).toThrow(
    'Invalid service setting',
  )
  await writeGrokBotService(dir, service)
  expect((await stat(join(dir, service.name))).mode & 0o777).toBe(0o600)
})
