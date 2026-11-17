import { NextResponse, type NextRequest } from 'next/server'
import { ownerProfileInput, updateOwnerProfile } from '@/lib/server/owner-access'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer '))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = ownerProfileInput.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const out = await updateOwnerProfile(ownerAccessDeps(), auth.slice(7).trim(), input.data)
    return NextResponse.json(
      'result' in out
        ? out.result
        : { error: out.error, ...('applied' in out ? { applied: out.applied } : {}) },
      { status: out.status },
    )
  } catch {
    return NextResponse.json({ error: 'profile_update_unavailable' }, { status: 503 })
  }
}
