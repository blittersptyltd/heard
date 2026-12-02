import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { authorizeOperator } from '@/lib/server/operator-access'
import { OperatorError } from '@/lib/server/operator'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { personaHash } from '@/lib/server/personas'

export async function POST(req: NextRequest) {
  const reply = (body: unknown, status: number) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  try {
    const me = await authorizeOperator(req)
    const code = randomBytes(24).toString('hex')
    const { error } = await createAdminClient()
      .from('persona_registrations')
      .insert({ code_hash: personaHash(code), created_by: me })
    if (error) throw new Error('code creation failed')
    return reply({ code, expiresInDays: 7 }, 201)
  } catch (error) {
    if (error instanceof OperatorError) return reply({ error: error.message }, error.status)
    return reply({ error: 'Could not create a registration code.' }, 503)
  }
}
