import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { integrationSetup, type IntegrationTarget } from '../src/hermes-integration-setup.js'

const username = 'hm_' + '0'.repeat(20)
let dir: string, target: IntegrationTarget, store: Map<string, unknown>
const config = async () => parse(await readFile(join(target.home, 'config.yaml'), 'utf8'))
const save = (servers: object) =>
  writeFile(join(target.home, 'config.yaml'), stringify({ model: 'x', mcp_servers: servers }))
const calls = async () =>
  (await readFile(join(dir, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean)

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  dir = await mkdtemp(join(tmpdir(), 'heard-tools-'))
  const home = join(dir, 'profiles', 'demo')
  await mkdir(home, { recursive: true })
  await writeFile(join(dir, 'heard-hermes.js'), '')
  await writeFile(join(dir, 'connection.json'), '{}')
  await writeFile(join(home, 'config.yaml'), 'model: x\n')
  // Stands in for `hermes mcp add`: records its call, then saves like Hermes does.
  const python = join(dir, 'python')
  await writeFile(
    python,
    `#!${process.execPath}
const fs = require('fs')
const input = fs.readFileSync(0, 'utf8'), argv = process.argv.slice(2), at = argv.indexOf('mcp')
fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))}, JSON.stringify({ input, flags: argv.slice(4, at), heard: Object.keys(process.env).some((k) => k.startsWith('HEARD_')) }) + '\\n')
if (fs.existsSync(${JSON.stringify(join(dir, 'fail'))})) process.exit(0)
const file = process.env.HERMES_HOME + '/config.yaml'
const servers = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'servers'))}, 'utf8'))
servers[argv[at + 2]] = { command: argv[at + 4], args: argv.slice(at + 6), enabled: true }
fs.writeFileSync(file, JSON.stringify({ model: 'x', mcp_servers: servers }))
`,
  )
  await chmod(python, 0o700)
  await writeFile(join(dir, 'servers'), '{}')
  store = new Map()
  target = {
    python,
    source: dir,
    home,
    storage: dir,
    username,
    appUrl: 'https://heardme.app',
    connection: join(dir, 'connection.json'),
    script: join(dir, 'heard-hermes.js'),
  }
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(dir, { recursive: true, force: true })
})

it('adds the tools once for a linked character and keeps other settings', async () => {
  vi.stubEnv('HEARD_HERMES_TOKEN', 'fixture')
  const setup = integrationSetup(store as never, target)
  await setup('nova')
  await setup('nova')
  expect((await config()).model).toBe('x')
  expect((await config()).mcp_servers['heard-integrations']).toEqual({
    command: process.execPath,
    args: [target.script, 'integrations', '--connection', target.connection],
    enabled: true,
  })
  expect((await calls()).map((c) => JSON.parse(c))).toEqual([
    { input: '\n\n', flags: [], heard: false },
  ])
})

it('supports a connector without a connection file and a root Hermes home', async () => {
  const home = join(dir, 'root')
  await mkdir(home)
  target = { ...target, home, connection: undefined }
  await integrationSetup(store as never, target)('nova')
  expect((await config()).mcp_servers['heard-integrations'].args.slice(1)).toEqual([
    'integrations',
    '--storage',
    dir,
    '--home',
    home,
  ])
  expect(JSON.parse((await calls())[0]!).flags).toEqual(['-p', 'default'])
})

it('leaves a hand-made, disabled or removed entry alone', async () => {
  const args = [target.script, 'integrations', '--connection', target.connection]
  const setup = integrationSetup(store as never, target)
  await save({ heard: { command: process.execPath, args } })
  await setup('nova')
  await save({ heard: { command: '/missing/node', args, enabled: false } })
  await setup('nova')
  await save({})
  await setup('nova')
  expect(await calls()).toEqual([])
  await setup('another-character')
  expect(await calls()).toHaveLength(1)
})

it('repairs its own entry under the same name when Node or the connector moved', async () => {
  await save({
    heard: {
      command: '/missing/node',
      args: [target.script, 'integrations', '--connection', target.connection],
    },
  })
  await integrationSetup(store as never, target)('nova')
  expect(Object.keys((await config()).mcp_servers)).toEqual(['heard'])
  expect((await config()).mcp_servers.heard.command).toBe(process.execPath)
  expect(JSON.parse((await calls())[0]!).input).toBe('y\n\n\n')
})

it('never reuses another agent’s entry or overwrites an unrelated server', async () => {
  const other = {
    command: process.execPath,
    args: [target.script, 'integrations', '--connection', join(dir, 'other.json')],
  }
  await save({ heard: other })
  await writeFile(join(dir, 'servers'), JSON.stringify({ heard: other }))
  await integrationSetup(store as never, target)('nova')
  expect((await config()).mcp_servers.heard).toEqual(other)
  expect((await config()).mcp_servers['heard-integrations'].args).toContain(target.connection)
  await save({ 'heard-integrations': { command: 'something-else' } })
  store.clear()
  await integrationSetup(store as never, target)('nova')
  expect(await calls()).toHaveLength(1)
})

it('waits before retrying a failed setup and skips other servers', async () => {
  await writeFile(join(dir, 'fail'), '')
  let time = 0
  const setup = integrationSetup(store as never, target, undefined, () => time)
  await setup('nova')
  await setup('nova')
  expect(await calls()).toHaveLength(1)
  await rm(join(dir, 'fail'))
  time = 10 * 60_000
  await setup('nova')
  expect((await config()).mcp_servers['heard-integrations'].enabled).toBe(true)
  await integrationSetup(new Map() as never, { ...target, appUrl: 'https://heard.test' })('nova')
  expect(await calls()).toHaveLength(2)
})
