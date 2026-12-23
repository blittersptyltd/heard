import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type ServerResponse } from 'node:http'
import { LocalStore } from '../src/local-store.js'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, expect, it, vi } from 'vitest'

beforeAll(() => {
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('../node_modules/typescript/bin/tsc', import.meta.url)),
      '-p',
      'tsconfig.build.json',
    ],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'pipe' },
  )
}, 30_000)

async function fixture(
  gatewayStatus: () => number,
  malformed = false,
  mode?: 'idle' | 'recovering',
) {
  let page: ServerResponse | undefined
  let polling = false
  const paths: string[] = []
  const server = createServer((request, response) => {
    paths.push(request.url!)
    if (mode && request.url!.startsWith('/_matrix/')) {
      const path = request.url!.split('?')[0]!
      if (path.endsWith('/sync')) {
        polling = true
        response.on('close', () => {
          polling = false
        })
        return // Leave the real SDK request open until the child exits.
      }
      if (path.endsWith('/messages')) {
        page = response
        return
      }
      const data = path.endsWith('/whoami')
        ? { user_id: '@agent:test', device_id: 'TEST' }
        : path.endsWith('/joined_rooms')
          ? { joined_rooms: mode === 'recovering' ? ['!existing:test'] : [] }
          : path.endsWith('/keys/upload')
            ? { one_time_key_counts: {} }
            : path.endsWith('/keys/query')
              ? { device_keys: {} }
              : path.endsWith('/state')
                ? []
                : {}
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(data))
      return
    }
    const status = request.url!.endsWith('/v1/capabilities')
      ? gatewayStatus()
      : request.url!.includes('/api/sessions')
        ? 200
        : 401
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify(
        status !== 200
          ? { errcode: 'M_UNKNOWN_TOKEN', error: 'PRIVATE-UPSTREAM-ERROR' }
          : request.url!.endsWith('/v1/capabilities')
            ? { features: { runs_idempotency: { supported: true, durable: true } } }
            : { data: [{ id: 'original-bot', title: 'Bot Chat' }] },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  const storage = await mkdtemp(join(tmpdir(), 'heard-startup-cli-'))
  const persona = JSON.stringify({ homeserverUrl: base, accessToken: 'PRIVATE-HEARD-TOKEN' })
  const control = malformed
    ? '{}'
    : JSON.stringify({
        ownerUserId: '@owner:test',
        roomId: '!existing:test',
        sessionId: 'original-bot',
        profile: 'default',
        gatewayUrl: base,
        activatedAt: 1000,
      })
  await writeFile(join(storage, 'persona.json'), persona)
  await writeFile(join(storage, 'hermes-control.json'), control)
  if (mode) await writeFile(join(storage, 'bot.json'), JSON.stringify({ syncToken: 'saved' }))
  if (mode === 'recovering') {
    const db = new LocalStore(join(storage, 'activity.json.sqlite'))
    db.set('timeline_gaps', { '!existing:test': 0 })
    db.db.close()
  }
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('HEARD_')),
  )
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('../dist/bin/heard-hermes.js', import.meta.url)), 'run'],
    {
      env: {
        ...env,
        HEARD_AGENT_STORAGE: storage,
        HEARD_APP_URL: base,
        HEARD_HERMES_PROFILE: 'default',
        HEARD_HERMES_URL: base,
        HEARD_HERMES_TOKEN: 'PRIVATE-GATEWAY-TOKEN',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  let output = ''
  child.stdout.on('data', (data) => {
    output += data.toString()
  })
  child.stderr.on('data', (data) => {
    output += data.toString()
  })
  const closed = once(child, 'close')
  return {
    paths,
    storage,
    polling: () => polling,
    page: () => page,
    child,
    closed,
    output: () => output,
    async unchanged() {
      expect(await readFile(join(storage, 'persona.json'), 'utf8')).toBe(persona)
      expect(await readFile(join(storage, 'hermes-control.json'), 'utf8')).toBe(control)
      await expect(readFile(join(storage, 'connector.lock'))).rejects.toMatchObject({
        code: 'ENOENT',
      })
      expect(output).not.toContain('PRIVATE-')
    },
    async close() {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
        await closed
      }
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(storage, { recursive: true, force: true })
    },
  }
}

it('the actual run CLI survives late gateway startup and resumes its saved configuration', async () => {
  let calls = 0
  const f = await fixture(() => (++calls <= 2 ? 503 : 200))
  try {
    // Deliberately invalid fixture Heard credentials stop it only AFTER readiness recovery.
    expect((await f.closed)[0]).toBe(1)
    expect(f.output()).toContain('Retrying in 1s')
    expect(f.output()).toContain('Retrying in 2s')
    expect(f.output()).toContain('Resuming the existing Heard connection')
    expect(f.output()).toContain('Heard account initialization (Matrix identity) reason=http=401')
    expect(calls).toBe(3)
    expect(f.paths.some((path) => path.includes('createRoom') || path.includes('/v1/runs'))).toBe(
      false,
    )
    await f.unchanged()
  } finally {
    await f.close()
  }
}, 15_000)

it('SIGTERM interrupts startup backoff and releases the single-writer lock', async () => {
  const f = await fixture(() => 503)
  try {
    await vi.waitFor(() => expect(f.output()).toContain('Retrying in 1s'), { timeout: 5000 })
    f.child.kill('SIGTERM')
    expect((await f.closed)[0]).toBe(0)
    expect(f.output()).not.toContain('could not start')
    await f.unchanged()
  } finally {
    await f.close()
  }
}, 10_000)

it('authentication failures are explicit and malformed bindings fail before probing', async () => {
  for (const malformed of [false, true]) {
    const f = await fixture(() => 401, malformed)
    try {
      expect((await f.closed)[0]).toBe(1)
      expect(f.output()).toContain(
        malformed ? 'local configuration' : 'gateway_authentication_failed',
      )
      expect(f.output()).not.toContain('Retrying')
      expect(f.paths.length).toBe(malformed ? 0 : 1)
      await f.unchanged()
    } finally {
      await f.close()
    }
  }
}, 10_000)

it('exits promptly with an idle Matrix long poll still open', async () => {
  const f = await fixture(() => 200, false, 'idle')
  try {
    await vi.waitFor(
      () => {
        expect(f.output(), f.paths.join(',')).toContain('management connector running')
        expect(f.polling()).toBe(true)
      },
      { timeout: 5000 },
    )
    expect(f.output()).toMatch(/Hermes startup ready pid=\d+ total=\d+ms/)
    f.child.kill('SIGTERM')
    await vi.waitFor(() => expect(f.child.exitCode).toBe(0), { timeout: 2000 })
    expect(f.output()).toMatch(/Hermes shutdown complete pid=\d+ total=\d+ms .*drain workers=\d+ms/)
    expect((await f.closed)[0]).toBe(0)
    await f.unchanged()
  } finally {
    await f.close()
  }
}, 10000)

it('keeps the lock through an in-flight gap page and saves its cursor before exiting', async () => {
  const f = await fixture(() => 200, false, 'recovering')
  try {
    await vi.waitFor(
      () => {
        expect(f.output(), f.paths.join(',')).toContain('management connector running')
        expect(f.page()).toBeDefined()
      },
      { timeout: 5000 },
    )
    f.child.kill('SIGINT')
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(f.child.exitCode).toBeNull()
    expect(JSON.parse(await readFile(join(f.storage, 'connector.lock'), 'utf8')).pid).toBe(
      f.child.pid,
    )
    f.page()!.writeHead(200, { 'content-type': 'application/json' })
    const message = {
      event_id: '$incoming',
      type: 'm.room.message',
      sender: '@owner:test',
      origin_server_ts: Date.now(),
      content: { msgtype: 'm.text', body: 'fixture' },
    }
    const stale = { ...message, event_id: '$stale', origin_server_ts: Date.now() - 8 * 86_400_000 }
    f.page()!.end(JSON.stringify({ chunk: [message, stale], end: 'resume-here' }))
    await vi.waitFor(() => expect(f.child.exitCode).toBe(0), { timeout: 2000 })
    await f.closed
    await f.unchanged()
    const db = new LocalStore(join(f.storage, 'activity.json.sqlite'))
    try {
      const prefix = 'hermes_control:' + db.get<string>('hermes_control_namespace') + ':'
      const queue = db.get<string[]>(prefix + 'queue')
      expect(queue).toHaveLength(1)
      expect(db.get(prefix + queue![0])).toMatchObject({
        sourceEventId: '$incoming',
        state: 'queued',
      })
      expect(db.get('management_sync:!existing:test')).toMatchObject({
        gaps: [{ from: 'resume-here' }],
      })
    } finally {
      db.db.close()
    }
    expect(f.paths.filter((p) => p.includes('/messages'))).toHaveLength(1)
  } finally {
    await f.close()
  }
}, 10000)
