import { NextResponse, type NextRequest } from 'next/server'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
import { manageOwnerHerdPost } from '@/lib/server/manage-owner-herd-post'

export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const result = await manageOwnerHerdPost(
      ownerAccessDeps(),
      token,
      await req.json().catch(() => null),
    )
    return NextResponse.json(result.body, { status: result.status })
  } catch {
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
