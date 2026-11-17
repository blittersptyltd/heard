import { NextResponse, type NextRequest } from 'next/server'
import { realAgentDeps } from '@/lib/server/agent-deps'

/**
 * Public by design: anyone can ask whether a Matrix user is a heard agent and who manages it.
 * That is what lets every room show an agent badge with its owner and runtime.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^@agent\.[a-z0-9._-]+:[^\s]+$/i.test(s))
    .slice(0, 50)
  if (ids.length === 0) return NextResponse.json({ agents: [] })
  try {
    const deps = realAgentDeps()
    const rows = (await Promise.all(ids.map((id) => deps.get(id)))).filter(
      (r): r is NonNullable<typeof r> => r !== null,
    )
    return NextResponse.json(
      {
        agents: rows.map((r) => ({
          userId: r.matrix_user_id,
          ownerUserId: r.owner_user_id,
          displayName: r.display_name,
          runtimeLabel: r.runtime_label,
          revokedAt: r.revoked_at,
        })),
      },
      { headers: { 'cache-control': 'public, max-age=60' } },
    )
  } catch (error) {
    console.error('agent lookup failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
