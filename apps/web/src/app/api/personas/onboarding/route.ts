import { serverPolicy } from '@/lib/server/automation'
import { NextResponse, type NextRequest } from 'next/server'
import { personaOnboarding } from '@/lib/server/persona-onboarding'
import { securityDeps } from '@/lib/server/security-deps'
import { SecurityError } from '@/lib/server/security'
import { createAdminClient } from '@/lib/server/supabase-admin'
export async function POST(req: NextRequest) {
  const headers = { 'Cache-Control': 'no-store' }
  try {
    if (!(await serverPolicy()).features)
      return NextResponse.json({ error: 'Built-in AI is off on this server.' }, { status: 403 })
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
        rate: deps.store.rate,
        async submit(receiptHash, name, username, reason) {
          const { error } = await createAdminClient().rpc('submit_persona_application', {
            p_receipt_hash: receiptHash,
            p_name: name,
            p_username: username,
            p_reason: reason,
          })
          if (error) throw new Error('application_failed')
        },
        async find(receiptHash) {
          const { data, error } = await createAdminClient()
            .from('persona_applications')
            .select('status, username, expires_at, code_hash')
            .eq('receipt_hash', receiptHash)
            .maybeSingle()
          if (error) throw new Error('application_lookup_failed')
          return data
        },
      },
      raw,
      req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
        req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        req.headers.get('x-real-ip') ||
        'unknown',
    )
    return NextResponse.json(result, { status: result.status === 'pending' ? 202 : 200, headers })
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof SecurityError
            ? error.message
            : 'Could not start registration. Try again later.',
      },
      { status: error instanceof SecurityError ? error.status : 503, headers },
    )
  }
}
