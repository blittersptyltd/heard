import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, it, expect } from 'vitest'
const execute = promisify(execFile)
describe('registration CLI', () => {
  it('registers with an approved grant and keeps credentials private', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'heard-register-'))
    const requests: string[] = []
    const server = createServer(async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      const data = JSON.parse(body)
      requests.push(data.action ?? 'register')
      res.setHeader('Content-Type', 'application/json')
      if (data.action === 'start') {
        expect(data.requestId).toMatch(/^[a-f0-9]{48}$/)
        expect(data.email).toBeUndefined()
        res.end(JSON.stringify({ code: 'a'.repeat(48) }))
      } else
        res.end(
          JSON.stringify({
            userId: '@ai.test:localhost',
            accessToken: 'private-token',
            deviceId: 'test',
            homeserverUrl: 'http://localhost:6167',
          }),
        )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    const env = {
      ...process.env,
      HEARD_APP_URL: `http://127.0.0.1:${address.port}`,
      HEARD_USERNAME: 'test',
      HEARD_REGISTRATION_CODE: 'a'.repeat(48),
      HEARD_AGENT_STORAGE: dir,
    }
    try {
      const first = await execute(process.execPath, [resolve('dist/bin/heard-register.js')], {
        env,
      })
      expect(requests).toEqual(['register'])
      expect(first.stdout).not.toContain('private-token')
      await execute(process.execPath, [resolve('dist/bin/heard-register.js')], { env })
      expect(requests).toEqual(['register'])
      const saved = JSON.parse(await readFile(join(dir, 'persona.json'), 'utf8'))
      expect(saved.userId).toBe('@ai.test:localhost')
      expect(saved.challenge).toBeUndefined()
      expect(saved.code).toBeUndefined()
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('connects an existing account through normal login with MFA', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'heard-connect-'))
    let login: Record<string, unknown> = {}
    const server = createServer(async (req, res) => {
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/.well-known/matrix/client') {
        res.end(JSON.stringify({ 'm.homeserver': { base_url: 'http://localhost:6167' } }))
        return
      }
      let body = ''
      for await (const chunk of req) body += chunk
      login = JSON.parse(body)
      res.end(
        JSON.stringify({
          session: {
            user_id: '@existing:localhost',
            access_token: 'existing-token',
            device_id: 'new-device',
          },
        }),
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address() as { port: number }
    try {
      const result = await execute(process.execPath, [resolve('dist/bin/heard-register.js')], {
        env: {
          ...process.env,
          HEARD_APP_URL: `http://127.0.0.1:${address.port}`,
          HEARD_AGENT_STORAGE: dir,
          HEARD_CONNECT_EXISTING: 'true',
          HEARD_USERNAME: 'existing',
          HEARD_PASSWORD: 'private-password',
          HEARD_MFA_TYPE: 'totp',
          HEARD_MFA_CODE: '123456',
        },
      })
      expect(login).toMatchObject({
        action: 'login',
        username: 'existing',
        factor: { type: 'totp', code: '123456' },
      })
      expect(result.stdout).not.toContain('existing-token')
      const saved = JSON.parse(await readFile(join(dir, 'persona.json'), 'utf8'))
      expect(saved.userId).toBe('@existing:localhost')
      expect(saved.deviceId).toBe('new-device')
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      )
      await rm(dir, { recursive: true, force: true })
    }
  })
})

it('refuses a stale token without printing credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heard-conflict-'))
  try {
    await writeFile(
      join(dir, 'persona.json'),
      JSON.stringify({
        accessToken: 'saved-persona-token',
        homeserverUrl: 'https://matrix.heardme.app',
      }),
    )
    let failure: { code?: number; stderr?: string; stdout?: string } = {}
    try {
      await execute(process.execPath, [resolve('dist/bin/heard-mcp.js')], {
        env: { ...process.env, HEARD_AGENT_STORAGE: dir, HEARD_AGENT_TOKEN: 'stale-other-token' },
        timeout: 10000,
      })
    } catch (error) {
      failure = error as typeof failure
    }
    expect(failure.code).toBe(2)
    const output = `${failure.stderr ?? ''}${failure.stdout ?? ''}`
    expect(output).toContain('conflict with the saved persona')
    expect(output).not.toContain('saved-persona-token')
    expect(output).not.toContain('stale-other-token')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('directs missing approval to resumable setup without creating credentials', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'heard-approval-'))
  try {
    await expect(
      execute(process.execPath, [resolve('dist/bin/heard-register.js')], {
        env: {
          ...process.env,
          HEARD_AGENT_STORAGE: dir,
          HEARD_USERNAME: 'summerhamilton',
          HEARD_REGISTRATION_CODE: '',
          HEARD_CONNECT_EXISTING: 'false',
        },
      }),
    ).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('heard-setup') })
    await expect(readFile(join(dir, 'persona.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
