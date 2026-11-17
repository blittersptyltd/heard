import { NextResponse, type NextRequest } from 'next/server'
import { assistantAccess } from '@/lib/server/owner-access'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer '))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const out = await assistantAccess(ownerAccessDeps(), auth.slice(7).trim())
    return NextResponse.json(out.status === 200 ? out.result : { error: out.error }, {
      status: out.status,
      headers: { 'cache-control': 'no-store' },
    })
  } catch {
    return NextResponse.json({ error: 'access_unavailable' }, { status: 503 })
  }
}
