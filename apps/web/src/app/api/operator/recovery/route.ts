import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { serverEnv } from '@/lib/server/env'
import { equalSecret } from '@/lib/server/security-crypto'
import { isOperator } from '@/lib/server/operator'
import { securityUser, SecurityError, startOperatorRecovery } from '@/lib/server/security'
import { securityDeps } from '@/lib/server/security-deps'

const HEADERS = { 'Cache-Control': 'no-store' }
const INPUT = z
  .object({ username: z.string().min(1).max(255), email: z.string().trim().email().max(254) })
  .strict()

/** Disabled by default. No browser token grants access to this support-only operation. */
export async function POST(req: NextRequest) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: HEADERS })
  try {
    const env = serverEnv()
    if (env.OPERATOR_RECOVERY_ENABLED !== 'true' || env.AUTH_SECURITY_ENABLED !== 'true')
      return reply({ error: 'Operator recovery is unavailable.' }, 404)
    if (
      !env.OPERATOR_RECOVERY_KEY ||
      env.OPERATOR_RECOVERY_KEY === env.AUTH_GATEWAY_KEY ||
      !equalSecret(req.headers.get('x-heard-recovery-key') ?? '', env.OPERATOR_RECOVERY_KEY)
    )
      return reply({ error: 'Unauthorised.' }, 403)
    if (!req.headers.get('content-type')?.includes('application/json'))
      return reply({ error: 'JSON is required.' }, 415)
    const raw = await req.text()
    if (raw.length > 1024) return reply({ error: 'Request is too large.' }, 413)
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      return reply({ error: 'Invalid request.' }, 400)
    }
    const parsed = INPUT.safeParse(value)
    if (!parsed.success) return reply({ error: 'Enter a username and email.' }, 400)
    const user = securityUser(
      parsed.data.username,
      process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost',
    )
    if (!isOperator(user, env.OPERATOR_USER_IDS))
      return reply({ error: 'Only configured operators can use this recovery path.' }, 403)
    return reply(
      await startOperatorRecovery(
        securityDeps(),
        user,
        parsed.data.email.toLowerCase(),
        req.headers.get('x-real-ip') ?? 'unknown',
      ),
      200,
    )
  } catch (error) {
    if (error instanceof SecurityError) return reply({ error: error.message }, error.status)
    console.error('Operator recovery failed', { kind: 'service_error' })
    return reply({ error: 'Could not send a recovery code. Try again later.' }, 503)
  }
}
