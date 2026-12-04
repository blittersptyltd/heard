import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { RegisterResult } from './homeserver-admin'

export const personaInput = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{48}$/),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]{3,32}$/),
    password: z.string().min(32).max(256),
  })
  .strict()
export const personaHash = (value: string) => createHash('sha256').update(value).digest('hex')
export interface PersonaDeps {
  claim(codeHash: string, username: string, credentialHash: string): Promise<boolean>
  register(username: string, password: string): Promise<RegisterResult>
  recordSignup(codeHash: string, username: string): Promise<void>
  login(username: string, password: string): Promise<{ accessToken: string; deviceId: string }>
}
export async function registerPersona(deps: PersonaDeps, raw: unknown) {
  const input = personaInput.parse(raw)
  const username = `ai.${input.username}`
  if (
    !(await deps.claim(
      personaHash(input.code),
      username,
      personaHash(`${input.code}:${input.password}`),
    ))
  )
    return { status: 403 as const, error: 'Invalid, expired or already used registration code.' }
  const registered = await deps.register(username, input.password)
  // A lost response can be retried with the original locally saved credentials.
  if (!registered.ok && registered.reason !== 'username_taken')
    return {
      status: 502 as const,
      error: 'Registration is unavailable. Retry with the same credentials.',
    }
  const session = await deps.login(username, input.password)
  await deps.recordSignup(personaHash(input.code), username)
  return { status: 201 as const, username, ...session }
}
