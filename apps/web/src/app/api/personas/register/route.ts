import { serverPolicy } from '@/lib/server/automation'
import { NextResponse, type NextRequest } from 'next/server'
import { personaInput, registerPersona } from '@/lib/server/personas'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { serverEnv } from '@/lib/server/env'
import { registerMatrixAccount } from '@/lib/server/homeserver-admin'
import { loginWithPassword } from '@/lib/server/homeserver-agent'
import { hashIp } from '@/lib/server/signup'

export async function POST(req: NextRequest) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  const input = personaInput.safeParse(await req.json().catch(() => null))
  if (!input.success) return reply({ error: 'Invalid registration details.' }, 400)
  try {
    if (!(await serverPolicy()).features)
      return NextResponse.json({ error: 'Built-in AI is off on this server.' }, { status: 403 })
    const env = serverEnv()
    const db = createAdminClient()
    const ip = hashIp(
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
      env.IP_HASH_SALT,
    )
    const { data: attempts, error } = await db.rpc('count_signup_attempts', {
      p_ip_hash: ip,
      p_since: new Date(Date.now() - 900_000).toISOString(),
    })
    if (error) throw new Error('rate check failed')
    if (Number(attempts) >= env.SIGNUP_RATE_LIMIT_MAX)
      return reply({ error: 'Try again later.' }, 429)
    const recorded = await db.from('signup_attempts').insert({ ip_hash: ip })
    if (recorded.error) throw new Error('rate record failed')
    const result = await registerPersona(
      {
        async claim(codeHash, username, credentialHash) {
          const { data, error } = await db.rpc('claim_persona_code', {
            p_code_hash: codeHash,
            p_username: username,
            p_credential_hash: credentialHash,
          })
          if (error) throw new Error('claim failed')
          return data === true
        },
        register: (username, password) =>
          registerMatrixAccount(env.HOMESERVER_URL, env.HOMESERVER_REGISTRATION_TOKEN, {
            username,
            password,
          }),
        async recordSignup(codeHash, username) {
          await db
            .rpc('finish_persona_signup', { p_code_hash: codeHash, p_username: username })
            .throwOnError()
        },
        login: (username, password) =>
          loginWithPassword(env.HOMESERVER_URL, username, password, 'AI persona'),
      },
      input.data,
    )
    if (result.status !== 201) return reply({ error: result.error }, result.status)
    return reply(
      {
        userId: `@${result.username}:${process.env['NEXT_PUBLIC_SERVER_NAME'] ?? 'localhost'}`,
        accessToken: result.accessToken,
        deviceId: result.deviceId,
        homeserverUrl: process.env['NEXT_PUBLIC_HOMESERVER_URL'] ?? env.HOMESERVER_URL,
      },
      201,
    )
  } catch {
    console.error('persona registration failed', { kind: 'service_error' })
    return reply(
      { error: 'Could not complete registration. Retry with the same credentials.' },
      503,
    )
  }
}
