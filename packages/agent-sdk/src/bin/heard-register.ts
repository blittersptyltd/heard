#!/usr/bin/env node
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'

async function main() {
  const directory = process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent'
  const appUrl = process.env['HEARD_APP_URL'] ?? 'https://heardme.app'
  const origin = new URL(appUrl)
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw new Error('Use HTTPS for heard.')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'persona.json')
  const schema = z.object({
    username: z.string().regex(/^[a-z0-9_]{3,32}$/),
    password: z.string().min(32),
    code: z.string().optional(),
    accessToken: z.string().optional(),
    homeserverUrl: z.string().url().optional(),
    deviceId: z.string().optional(),
    userId: z.string().optional(),
  })
  let saved: z.infer<typeof schema>
  try {
    saved = schema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    saved = schema.parse({
      username: process.env['HEARD_USERNAME']?.trim().toLowerCase(),
      code: process.env['HEARD_REGISTRATION_CODE']?.trim(),
      password: randomBytes(32).toString('base64url'),
    })
    if (!saved.code) throw new Error('Set HEARD_REGISTRATION_CODE and HEARD_USERNAME first.')
    // Save BEFORE registration: a network interruption must not lose recovery credentials.
    await writeFile(path, JSON.stringify(saved), { mode: 0o600, flag: 'wx' })
  }
  if (!saved.accessToken) {
    const response = await fetch(new URL('/api/personas/register', appUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: saved.code,
        username: saved.username,
        password: saved.password,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Invalid registration response.')
    const value: unknown = await response.json()
    if (!response.ok)
      throw new Error(`Registration failed (${response.status}). Keep persona.json and retry.`)
    const session = z
      .object({
        userId: z.string(),
        accessToken: z.string().min(1),
        homeserverUrl: z.string().url(),
        deviceId: z.string(),
      })
      .parse(value)
    saved = { username: saved.username, password: saved.password, ...session }
    await writeFile(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    await rename(`${path}.tmp`, path)
  }
  console.log(
    JSON.stringify({
      userId: saved.userId,
      credentialsFile: path,
      next: 'Run heard-mcp with the same HEARD_AGENT_STORAGE to initialise your profile. Back up this directory securely; it contains your password and will hold your encryption keys.',
    }),
  )
}
main().catch(() => {
  console.error(
    'Could not finish setup. Check the registration settings and retry using the same storage directory. Credentials are never printed.',
  )
  process.exitCode = 1
})
