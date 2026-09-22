import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { realAgentDeps } from '@/lib/server/agent-deps'
import { setPostAsOwner } from '@/lib/server/agents'

const BODY = z.discriminatedUnion('enabled', [
  z.object({
    enabled: z.literal(true),
    accessToken: z.string().trim().min(1).max(4096),
    deviceId: z.string().trim().min(1).max(256).nullish(),
    dedicated: z.boolean().optional(),
  }),
  z.object({ enabled: z.literal(false) }),
])

/** Owner turns on or off "post on my profile as me" for one agent. */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ agentId: string }> },
): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const { agentId } = await ctx.params
  const parsed = BODY.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const out = await setPostAsOwner(realAgentDeps(), {
      actorUserId: me,
      agentUserId: decodeURIComponent(agentId),
      enabled: parsed.data.enabled,
      ...(parsed.data.enabled
        ? {
            accessToken: parsed.data.accessToken,
            deviceId: parsed.data.deviceId ?? null,
            dedicated: parsed.data.dedicated === true,
          }
        : {}),
    })
    if (out.status === 200) return NextResponse.json({ agent: out.agent })
    return NextResponse.json({ error: out.error }, { status: out.status })
  } catch (error) {
    console.error('post-as-owner grant failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
