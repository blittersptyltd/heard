import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { isOperator } from '@/lib/server/operator'
import { serverEnv } from '@/lib/server/env'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { personaHash } from '@/lib/server/personas'

export async function POST(req: NextRequest) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  try {
    const me = await whoIs(req)
    if (!me) return reply({ error: 'Please sign in.' }, 401)
    if (!isOperator(me, serverEnv().OPERATOR_USER_IDS))
      return reply({ error: 'Operators only.' }, 403)
    const code = randomBytes(24).toString('hex')
    const { error } = await createAdminClient()
      .from('persona_registrations')
      .insert({ code_hash: personaHash(code), created_by: me })
    if (error) throw new Error('code creation failed')
    return reply({ code, expiresInDays: 7 }, 201)
  } catch {
    return reply({ error: 'Could not create a registration code.' }, 503)
  }
}
