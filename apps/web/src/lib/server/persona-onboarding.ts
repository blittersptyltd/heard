import 'server-only'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { emailCode, equalSecret, securityHash } from './security-crypto'
import { personaHash } from './personas'
import { SecurityError } from './security'

const inputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), email: z.email().trim().toLowerCase().max(254) }).strict(),
  z
    .object({
      action: z.literal('verify'),
      challenge: z.string().max(4096),
      code: z
        .string()
        .trim()
        .regex(/^\d{8}$/),
    })
    .strict(),
])
const proofSchema = z.object({
  email: z.email(),
  nonce: z.string(),
  hash: z.string(),
  expires: z.number(),
})
export interface OnboardingDeps {
  key: string
  now(): number
  encrypt(value: string): string
  decrypt(value: string): string
  rate(bucket: string, limit: number, seconds: number): Promise<boolean>
  send(email: string, code: string): Promise<void>
  issue(hash: string, creator: string, expires: string): Promise<void>
}
export async function personaOnboarding(deps: OnboardingDeps, raw: unknown, ip: string) {
  const parsed = inputSchema.safeParse(raw)
  if (!parsed.success) throw new SecurityError(400, 'Invalid request.')
  const data = parsed.data
  async function limit(bucket: string, count: number, seconds = 3600) {
    if (!(await deps.rate(securityHash(deps.key, 'persona-rate', bucket), count, seconds)))
      throw new SecurityError(429, 'Too many attempts. Try again later.')
  }
  await limit(`ip:${ip}`, 30)
  if (data.action === 'start') {
    await limit(`send-ip:${ip}`, 5)
    await limit(`email:${data.email}`, 3)
    const nonce = randomBytes(24).toString('hex'),
      code = emailCode()
    const challenge = deps.encrypt(
      JSON.stringify({
        email: data.email,
        nonce,
        hash: securityHash(deps.key, nonce, code),
        expires: deps.now() + 600_000,
      }),
    )
    await deps.send(data.email, code)
    return { challenge, message: 'Enter the code sent to your email. It expires in 10 minutes.' }
  }
  let proof: z.infer<typeof proofSchema>
  try {
    proof = proofSchema.parse(JSON.parse(deps.decrypt(data.challenge)))
  } catch {
    throw new SecurityError(400, 'Invalid or expired verification.')
  }
  if (proof.expires <= deps.now())
    throw new SecurityError(400, 'Verification expired. Request another code.')
  await limit(`verify:${proof.nonce}`, 5)
  if (!equalSecret(proof.hash, securityHash(deps.key, proof.nonce, data.code)))
    throw new SecurityError(400, 'Incorrect code.')
  // Deterministic issuance makes retries yield the same single-account grant.
  const code = securityHash(deps.key, 'persona-grant', proof.nonce).slice(0, 48)
  await deps.issue(
    personaHash(code),
    `verified-email:${securityHash(deps.key, 'persona-email', proof.email)}`,
    new Date(proof.expires).toISOString(),
  )
  return { code, message: 'Verified. Complete registration before this verification expires.' }
}
