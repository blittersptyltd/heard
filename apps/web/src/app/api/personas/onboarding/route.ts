import { NextResponse, type NextRequest } from 'next/server'
import { personaOnboarding } from '@/lib/server/persona-onboarding'
import { securityDeps } from '@/lib/server/security-deps'
import { SecurityError } from '@/lib/server/security'
import { createAdminClient } from '@/lib/server/supabase-admin'
export async function POST(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' }
  try {
    if (!req.headers.get('content-type')?.includes('application/json'))
      throw new SecurityError(415, 'JSON is required.')
    const text = await req.text()
    if (text.length > 8192) throw new SecurityError(413, 'Request too large.')
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      throw new SecurityError(400, 'Invalid request.')
    }
    const deps = securityDeps()
    const result = await personaOnboarding(
      {
        key: deps.hashKey,
        now: deps.now,
        encrypt: deps.encrypt,
        decrypt: deps.decrypt,
        rate: deps.store.rate,
        send: (email, code) => deps.send('email', email, code),
        async issue(hash, creator, expires) {
          const { error } = await createAdminClient()
            .from('persona_registrations')
            .upsert(
              { code_hash: hash, created_by: creator, expires_at: expires },
              { onConflict: 'code_hash', ignoreDuplicates: true },
            )
          if (error) throw new Error('grant_failed')
        },
      },
      raw,
      req.headers.get('x-real-ip') ?? 'unknown',
    )
    return NextResponse.json(result, { headers })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof SecurityError
            ? error.message
            : 'Could not complete verification. Try again later.',
      },
      { status: error instanceof SecurityError ? error.status : 503, headers },
    )
  }
}
