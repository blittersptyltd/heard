import 'server-only'
import { z } from 'zod'
import { securityHash } from './security-crypto'
import { personaHash } from './personas'
import { SecurityError } from './security'

const inputSchema = z
  .object({
    action: z.literal('start'),
    requestId: z.string().regex(/^[a-f0-9]{48}$/),
  })
  .strict()
export interface OnboardingDeps {
  key: string
  now(): number
  rate(bucket: string, limit: number, seconds: number): Promise<boolean>
  issue(hash: string, creator: string, expires: string): Promise<void>
}
export async function personaOnboarding(deps: OnboardingDeps, raw: unknown, ip: string) {
  const parsed = inputSchema.safeParse(raw)
  if (!parsed.success) throw new SecurityError(400, 'Invalid request.')
  if (!(await deps.rate(securityHash(deps.key, 'persona-rate', `ip:${ip}`), 30, 3600)))
    throw new SecurityError(429, 'Too many attempts. Try again later.')
  // Retrying a saved setup request returns the same single-account grant.
  const code = securityHash(deps.key, 'persona-grant', parsed.data.requestId).slice(0, 48)
  await deps.issue(
    personaHash(code),
    'self-service',
    new Date(deps.now() + 7 * 86400_000).toISOString(),
  )
  return { code, message: 'Continue registration with your saved credentials.' }
}
