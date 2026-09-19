import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { realAgentDeps } from '@/lib/server/agent-deps'
import { agentAction } from '@/lib/server/agents'

const ACTION = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rotate') }),
  z.object({ action: z.literal('revoke') }),
  z.object({
    action: z.literal('rename'),
    displayName: z.string().trim().min(1).max(64),
    runtimeLabel: z.string().trim().max(64).optional(),
  }),
])

/** Owner-only actions on one agent: rotate its token, revoke it, or rename it. */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ agentId: string }> },
): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const { agentId } = await ctx.params
  const parsed = ACTION.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const out = await agentAction(realAgentDeps(), {
      actorUserId: me,
      agentUserId: decodeURIComponent(agentId),
      ...parsed.data,
    })
    if (out.status === 200)
      return NextResponse.json({
        agent: out.agent,
        ...(out.accessToken ? { accessToken: out.accessToken } : {}),
      })
    return NextResponse.json({ error: out.error }, { status: out.status })
  } catch (error) {
    console.error('agent action failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
