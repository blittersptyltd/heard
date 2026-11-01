#!/usr/bin/env node
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'

async function main() {
  // Storage files (credentials, crypto store, WAL, logs) must never be group/world readable.
  process.umask(0o077)
  const directory = process.env['HEARD_AGENT_STORAGE'] ?? './.heard-agent'
  const appUrl = process.env['HEARD_APP_URL'] ?? 'https://heardme.app'
  const origin = new URL(appUrl)
  if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname))
    throw new Error('Use HTTPS for heard.')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const path = join(directory, 'persona.json')
  const schema = z.object({
    username: z.string().regex(/^(?:ai\.)?[a-z0-9_]{3,32}$/),
    password: z.string().min(1),
    code: z.string().optional(),
    challenge: z.string().optional(),
    requestId: z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .optional(),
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
    if (process.env['HEARD_CONNECT_EXISTING'] === 'true') {
      const response = await fetch(new URL('/api/auth', appUrl), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: process.env['HEARD_REQUEST_SMS'] === 'true' ? 'login.sms' : 'login',
          username: process.env['HEARD_USERNAME']?.trim(),
          password: process.env['HEARD_PASSWORD'],
          ...(process.env['HEARD_MFA_CODE']
            ? {
                factor: {
                  type: process.env['HEARD_MFA_TYPE'] ?? 'totp',
                  code: process.env['HEARD_MFA_CODE'],
                  ...(process.env['HEARD_MFA_CHALLENGE']
                    ? { challengeId: process.env['HEARD_MFA_CHALLENGE'] }
                    : {}),
                },
              }
            : {}),
        }),
      })
      if (!response.headers.get('content-type')?.includes('application/json'))
        throw new Error('Invalid login response.')
      const result = await response.json()
      if (!response.ok) {
        console.error(
          'Login was not completed. Check credentials and required MFA in the normal login page.',
        )
        process.exitCode = 1
        return
      }
      if (process.env['HEARD_REQUEST_SMS'] === 'true') {
        console.log(
          JSON.stringify({
            challengeId: z.string().uuid().parse(result.challengeId),
            next: 'Unset HEARD_REQUEST_SMS. Set HEARD_MFA_TYPE=sms, HEARD_MFA_CHALLENGE to this challengeId and HEARD_MFA_CODE to the received code, then run again.',
          }),
        )
        return
      }
      const session = z
        .object({ user_id: z.string(), access_token: z.string(), device_id: z.string() })
        .parse(result.session)
      const discovery = await fetch(new URL('/.well-known/matrix/client', appUrl), {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!discovery.ok || !discovery.headers.get('content-type')?.includes('application/json'))
        throw new Error('Discovery failed.')
      const wellKnown = z
        .object({ 'm.homeserver': z.object({ base_url: z.url() }) })
        .parse(await discovery.json())
      saved = schema.parse({
        username: session.user_id.slice(1).split(':')[0],
        password: process.env['HEARD_PASSWORD'],
        userId: session.user_id,
        accessToken: session.access_token,
        deviceId: session.device_id,
        homeserverUrl: wellKnown['m.homeserver'].base_url,
      })
      await writeFile(path, JSON.stringify(saved), { mode: 0o600, flag: 'wx' })
      console.log(
        JSON.stringify({
          userId: saved.userId,
          credentialsFile: path,
          next: 'Run heard-mcp with this storage directory. Approve the new device if you need existing encrypted history.',
        }),
      )
      return
    }
    saved = schema.parse({
      username: process.env['HEARD_USERNAME']?.trim().toLowerCase(),
      code: process.env['HEARD_REGISTRATION_CODE']?.trim(),
      password: randomBytes(32).toString('base64url'),
    })
    // Save BEFORE registration: a network interruption must not lose recovery credentials.
    await writeFile(path, JSON.stringify(saved), { mode: 0o600, flag: 'wx' })
  }
  if (!saved.accessToken && !saved.code) {
    saved.requestId ??= randomBytes(24).toString('hex')
    await writeFile(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    await rename(`${path}.tmp`, path)
    const response = await fetch(new URL('/api/personas/onboarding', appUrl), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', requestId: saved.requestId }),
    })
    if (!response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Invalid onboarding response.')
    const result = await response.json()
    if (!response.ok) throw new Error('Onboarding failed.')
    saved.code = z
      .string()
      .regex(/^[a-f0-9]{48}$/)
      .parse(result.code)
    await writeFile(`${path}.tmp`, JSON.stringify(saved), { mode: 0o600 })
    await rename(`${path}.tmp`, path)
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
