import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

const HOMESERVER = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const REGISTRATION_TOKEN = process.env['HEARD_REGISTRATION_TOKEN'] ?? 'heard-local-dev'
const BIN = join(process.cwd(), 'dist/bin/heard-mcp.js')
const DAEMON = join(process.cwd(), 'test/fixtures/connector-daemon.mjs')
let available = false
try {
  available = (await fetch(`${HOMESERVER}/_matrix/client/versions`)).ok
} catch {
  /* local integration only */
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitFor(check: () => boolean | Promise<boolean>, timeout = 30_000) {
  const deadline = Date.now() + timeout
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('Timed out')
    await sleep(50)
  }
}

/** A fresh throwaway account on the local dev homeserver. */
async function throwawayAccount(): Promise<string> {
  const register = (body: unknown) =>
    fetch(`${HOMESERVER}/_matrix/client/v3/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((response) => response.json() as Promise<Record<string, unknown>>)
  const { session } = await register({})
  const result = await register({
    username: `resilience${Date.now()}${Math.floor(Math.random() * 1000)}`,
    password: `throwaway-${Math.random()}-${Math.random()}`,
    auth: { type: 'm.login.registration_token', token: REGISTRATION_TOKEN, session },
  })
  if (typeof result['access_token'] !== 'string') throw new Error('Registration failed')
  return result['access_token']
}

const children: ChildProcess[] = []
const directories: string[] = []
function storage() {
  const dir = mkdtempSync(join(tmpdir(), 'heard-resilience-'))
  directories.push(dir)
  return dir
}

function startDaemon(storageDir: string, token: string, delayMs = 0, env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [DAEMON, storageDir, HOMESERVER, token, String(delayMs)], {
    stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, NODE_NO_WARNINGS: '1', ...env },
  })
  children.push(child)
  let stderr = ''
  child.stderr!.on('data', (chunk) => (stderr += chunk))
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  return {
    child,
    ready: () => waitFor(() => stderr.includes('CONNECTOR READY'), 60_000),
    async stop() {
      if (child.exitCode === null) child.kill('SIGTERM')
      await exited
    },
  }
}

interface Message {
  id?: number | string
  method?: string
  result?: Record<string, unknown> & {
    tools?: { name: string }[]
    content?: { text: string }[]
    isError?: boolean
  }
  error?: { message: string }
}

function startProxy(storageDir: string, token: string) {
  const startedAt = Date.now()
  const child = spawn(process.execPath, [BIN], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      HEARD_AGENT_STORAGE: storageDir,
      HEARD_AGENT_TOKEN: token,
      HEARD_HOMESERVER_URL: HOMESERVER,
      NODE_NO_WARNINGS: '1',
    },
  })
  children.push(child)
  const messages: (Message & { at: number })[] = []
  let buffer = ''
  let stderr = ''
  child.stderr!.on('data', (chunk) => (stderr += chunk))
  child.stdout!.on('data', (chunk) => {
    buffer += chunk
    let index
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      try {
        messages.push({ ...(JSON.parse(line) as Message), at: Date.now() - startedAt })
      } catch {
        /* not JSON-RPC */
      }
    }
  })
  child.stdin!.on('error', () => undefined)
  const exit = new Promise<{ code: number | null; signal: string | null }>((resolve) =>
    child.once('exit', (code, signal) => resolve({ code, signal })),
  )
  let nextId = 1
  const write = (message: unknown) => child.stdin!.write(`${JSON.stringify(message)}\n`)
  const request = async (method: string, params: unknown = {}, timeout = 30_000) => {
    const id = nextId++
    write({ jsonrpc: '2.0', id, method, params })
    await waitFor(() => messages.some((m) => m.id === id), timeout)
    return messages.find((m) => m.id === id)!
  }
  return {
    child,
    messages,
    exit,
    stderr: () => stderr,
    request,
    notify: (method: string) => write({ jsonrpc: '2.0', method }),
    async initialize() {
      const response = await request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'resilience-test', version: '1' },
      })
      write({ jsonrpc: '2.0', method: 'notifications/initialized' })
      return response
    },
    call: (name: string, args: Record<string, unknown> = {}) =>
      request('tools/call', { name, arguments: args }),
  }
}

async function health(storageDir: string) {
  const connection = JSON.parse(readFileSync(join(storageDir, 'connector.json'), 'utf8')) as {
    url: string
    token: string
  }
  const response = await fetch(new URL('/health', connection.url), {
    headers: { Authorization: `Bearer ${connection.token}` },
  })
  return (await response.json()) as { sessions: number; connectorReady: boolean }
}

afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null) child.kill('SIGKILL')
})
afterAll(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(!available)('heard-mcp connector resilience', () => {
  let token = ''
  beforeAll(async () => {
    token = await throwawayAccount()
  })

  it('evicts sessions of SIGKILLed proxies instead of refusing new ones, with JSON errors', async () => {
    const dir = storage()
    const daemon = startDaemon(dir, token, 0, { HEARD_CONNECTOR_MAX_SESSIONS: '16' })
    await daemon.ready()
    const killed = Array.from({ length: 17 }, () => startProxy(dir, token))
    for (const proxy of killed) {
      const init = await proxy.initialize()
      expect(init.result?.['serverInfo']).toMatchObject({ name: 'heard' })
    }
    await waitFor(async () => (await health(dir)).sessions === 16)
    for (const proxy of killed) proxy.child.kill('SIGKILL')
    await Promise.all(killed.map((proxy) => proxy.exit))

    const survivor = startProxy(dir, token)
    await survivor.initialize()
    const who = await survivor.call('whoami')
    expect(who.result?.isError).toBeFalsy()
    expect(JSON.parse(who.result!.content![0]!.text).userId).toMatch(/^@resilience/)
    expect((await health(dir)).sessions).toBeLessThanOrEqual(16)

    const connection = JSON.parse(readFileSync(join(dir, 'connector.json'), 'utf8')) as {
      url: string
      token: string
    }
    const unknown = await fetch(connection.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${connection.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'Mcp-Session-Id': 'no-such-session',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(unknown.status).toBe(404)
    expect((await unknown.json()).error.message).toContain('Session not found')
    const get = await fetch(connection.url, {
      headers: { Authorization: `Bearer ${connection.token}` },
    })
    expect(get.status).toBe(400)
    expect((await get.json()).error.message).toContain('Mcp-Session-Id')
    await daemon.stop()
  })

  it('answers initialize within a second during a slow connector start, then delivers real tools', async () => {
    const dir = storage()
    // Service-managed persona: heard-mcp must never become a second crypto owner.
    writeFileSync(join(dir, 'grokbot.json'), '{}')
    const proxy = startProxy(dir, token)
    const init = await proxy.initialize()
    console.info(`initialize answered ${init.at}ms after launch with no connector running`)
    expect(init.at).toBeLessThan(1200)
    expect(init.result?.['capabilities']).toMatchObject({ tools: { listChanged: true } })
    const provisional = await proxy.request('tools/list')
    const names = provisional.result!.tools!.map((tool) => tool.name)
    expect(names).toEqual(expect.arrayContaining(['whoami', 'runtime_status', 'reply_dm']))
    const early = await proxy.call('whoami')
    expect(early.result?.isError).toBe(true)
    expect(early.result!.content![0]!.text).toContain('heard_connector_starting')

    const daemon = startDaemon(dir, token, 6000)
    // Connected to the listening connector while it still syncs: real list, warming-up calls.
    await waitFor(() => proxy.messages.some((m) => m.method === 'notifications/tools/list_changed'))
    const warming = await proxy.call('whoami')
    expect(warming.result?.isError).toBe(true)
    expect(warming.result!.content![0]!.text).toContain('heard_warming_up')
    expect((await health(dir)).connectorReady).toBe(false)
    const real = await proxy.request('tools/list')
    expect(real.result!.tools!.map((tool) => tool.name).sort()).toEqual([...names].sort())
    await daemon.ready()
    const who = await proxy.call('whoami')
    expect(who.result?.isError).toBeFalsy()
    expect(JSON.parse(who.result!.content![0]!.text).userId).toMatch(/^@resilience/)
    expect(proxy.child.exitCode).toBeNull()

    // Connector restart: the same stdio session re-initializes transparently.
    await daemon.stop()
    const restarted = startDaemon(dir, token)
    await restarted.ready()
    await waitFor(
      () =>
        proxy.messages.filter((m) => m.method === 'notifications/tools/list_changed').length > 1,
    )
    const again = await proxy.call('whoami')
    expect(again.result?.isError).toBeFalsy()
    proxy.child.stdin!.end()
    expect(await proxy.exit).toEqual({ code: 0, signal: null })
    await restarted.stop()
  })

  it('exits and releases its session when stdin closes or on SIGHUP', async () => {
    const dir = storage()
    const daemon = startDaemon(dir, token)
    await daemon.ready()
    const baseline = (await health(dir)).sessions

    const closing = startProxy(dir, token)
    await closing.initialize()
    await closing.call('whoami')
    expect((await health(dir)).sessions).toBe(baseline + 1)
    const closedAt = Date.now()
    closing.child.stdin!.end()
    expect(await closing.exit).toEqual({ code: 0, signal: null })
    expect(Date.now() - closedAt).toBeLessThan(3000)
    expect((await health(dir)).sessions).toBe(baseline)

    const hangup = startProxy(dir, token)
    await hangup.initialize()
    await hangup.call('whoami')
    expect((await health(dir)).sessions).toBe(baseline + 1)
    hangup.child.kill('SIGHUP')
    expect(await hangup.exit).toEqual({ code: 0, signal: null })
    expect((await health(dir)).sessions).toBe(baseline)

    // The client's read end goes away (EPIPE on the next write).
    const broken = startProxy(dir, token)
    await broken.initialize()
    expect((await health(dir)).sessions).toBe(baseline + 1)
    broken.child.stdout!.destroy()
    broken.child.stdin!.write(`${JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'ping' })}\n`)
    expect(await broken.exit).toEqual({ code: 0, signal: null })
    expect((await health(dir)).sessions).toBe(baseline)
    await daemon.stop()
  })

  it('expires idle sessions left by killed proxies', async () => {
    const dir = storage()
    const daemon = startDaemon(dir, token, 0, { HEARD_CONNECTOR_SESSION_IDLE_MS: '1000' })
    await daemon.ready()
    const live = startProxy(dir, token)
    await live.initialize()
    const killed = startProxy(dir, token)
    await killed.initialize()
    expect((await health(dir)).sessions).toBe(2)
    killed.child.kill('SIGKILL')
    // The live proxy keeps its notification stream open, so only the dead session expires.
    await waitFor(async () => (await health(dir)).sessions === 1, 10_000)
    await sleep(1500)
    expect((await health(dir)).sessions).toBe(1)
    const who = await live.call('whoami')
    expect(who.result?.isError).toBeFalsy()
    await daemon.stop()
  })
})
