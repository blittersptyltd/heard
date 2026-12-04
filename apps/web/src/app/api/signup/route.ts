import { NextResponse, type NextRequest } from 'next/server'
import { SIGNUP_SCHEMA } from '@/lib/signup-schema'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { registerMatrixAccount } from '@/lib/server/homeserver-admin'
import { SIGNUP_RATE_LIMIT, hashIp, signup, type SignupDeps } from '@/lib/server/signup'

function clientIp(req: NextRequest): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  )
}

function realDeps(): SignupDeps {
  const env = serverEnv()
  const db = createAdminClient()
  return {
    async countRecentAttempts(ipHash, since) {
      const { data, error } = await db.rpc('count_signup_attempts', {
        p_ip_hash: ipHash,
        p_since: since.toISOString(),
      })
      if (error) throw new Error(`count_signup_attempts: ${error.message}`)
      return typeof data === 'number' ? data : 0
    },
    async recordAttempt(ipHash) {
      const { error } = await db.from('signup_attempts').insert({ ip_hash: ipHash })
      if (error) throw new Error(`signup_attempts insert: ${error.message}`)
    },
    async inviteIsValid(code) {
      const { data, error } = await db
        .from('invites')
        .select('uses_left, expires_at')
        .eq('code', code)
        .maybeSingle<{ uses_left: number; expires_at: string | null }>()
      if (error) throw new Error(`invites select: ${error.message}`)
      if (!data || data.uses_left <= 0) return false
      return !data.expires_at || new Date(data.expires_at) > new Date()
    },
    async consumeInvite(code, userId) {
      const { data, error } = await db.rpc('finish_invited_signup', {
        p_code: code,
        p_user: userId,
      })
      if (error) throw new Error(`consume_invite: ${error.message}`)
      return data === true
    },
    register: (username, password) =>
      registerMatrixAccount(env.HOMESERVER_URL, env.HOMESERVER_REGISTRATION_TOKEN, {
        username,
        password,
      }),
    now: () => new Date(),
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  }
  const parsed = SIGNUP_SCHEMA.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })

  try {
    const env = serverEnv()
    const outcome = await signup(
      realDeps(),
      { ...parsed.data, ipHash: hashIp(clientIp(req), env.IP_HASH_SALT) },
      { ...SIGNUP_RATE_LIMIT, max: env.SIGNUP_RATE_LIMIT_MAX },
    )
    if (outcome.status === 201)
      return NextResponse.json({ userId: outcome.userId }, { status: 201 })
    return NextResponse.json({ error: outcome.error }, { status: outcome.status })
  } catch (error) {
    console.error('signup failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
