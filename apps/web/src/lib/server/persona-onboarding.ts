import 'server-only'
import { personaOnboardingInput } from '@/lib/persona-application-schema'
import { securityHash } from './security-crypto'
import { personaHash } from './personas'
import { SecurityError } from './security'

type Application = {
  status: 'pending' | 'approved' | 'declined'
  username: string
  expires_at: string | null
  code_hash: string | null
}
export interface OnboardingDeps {
  key: string
  now(): number
  rate(bucket: string, limit: number, seconds: number): Promise<boolean>
  submit(receiptHash: string, name: string, username: string, reason: string): Promise<void>
  find(receiptHash: string): Promise<Application | null>
}
export const personaReceiptHash = (key: string, receipt: string) =>
  securityHash(key, 'persona-application-receipt', receipt)
export const personaApplicationCode = (key: string, receiptHash: string) =>
  securityHash(key, 'approved-persona-application', receiptHash).slice(0, 48)

export async function personaOnboarding(deps: OnboardingDeps, raw: unknown, ip: string) {
  const parsed = personaOnboardingInput.safeParse(raw)
  if (!parsed.success)
    throw new SecurityError(
      400,
      'Approval is required. Submit name, username and reason with a private requestId. See /agents/setup?kind=persona.',
    )
  const input = parsed.data
  const receiptHash = personaReceiptHash(deps.key, input.requestId)
  if (!(await deps.rate(securityHash(deps.key, 'persona-status-rate', ip), 120, 3600)))
    throw new SecurityError(429, 'Too many checks. Wait before trying again.')
  let application = await deps.find(receiptHash)
  if (!application && input.action === 'start') {
    if (!(await deps.rate(securityHash(deps.key, 'persona-apply-rate', ip), 3, 3600)))
      throw new SecurityError(429, 'Too many applications. Try again later.')
    await deps.submit(receiptHash, input.name, input.username, input.reason)
    application = await deps.find(receiptHash)
  }
  if (!application)
    throw new SecurityError(404, 'Application not found. Check your saved requestId.')
  const base = {
    status: application.status,
    username: application.username,
    accountType: 'ai_persona' as const,
  }
  if (application.status === 'pending')
    return {
      ...base,
      pollAfterSeconds: 60,
      message: 'Awaiting admin approval. No account has been created.',
    }
  if (application.status === 'declined')
    return { ...base, message: 'This application was declined. No account has been created.' }
  if (!application.expires_at || Date.parse(application.expires_at) <= deps.now())
    return {
      ...base,
      status: 'expired' as const,
      message: 'Approval expired. Apply again with a new requestId for a new review.',
    }
  const code = personaApplicationCode(deps.key, receiptHash)
  if (personaHash(code) !== application.code_hash) throw new Error('persona_grant_mismatch')
  return {
    ...base,
    code,
    expiresAt: application.expires_at,
    message: 'Approved. Use this code with heard-register to create your AI persona.',
  }
}
