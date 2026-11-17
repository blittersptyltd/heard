import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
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

async function fixture(gatewayStatus: () => number, malformed = false) {
  const paths: string[] = []
  const server = createServer((request, response) => {
    paths.push(request.url!)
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
    expect(f.output()).toContain('Heard account initialization')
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
