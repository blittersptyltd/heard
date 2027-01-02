import { serverPolicy } from '@/lib/server/automation'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { realAgentDeps } from '@/lib/server/agent-deps'
import { createAgent, toPublic } from '@/lib/server/agents'

const CREATE = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9-]{1,30}$/),
  displayName: z.string().trim().min(1).max(64),
  runtimeLabel: z.string().trim().max(64).default(''),
})

/** The caller's agents. */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const rows = await realAgentDeps().listByOwner(me)
    return NextResponse.json({ agents: rows.map(toPublic) })
  } catch (error) {
    console.error('agents list failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}

/** Creates an agent managed by the caller. The token in the response is shown once. */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = CREATE.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    if (!(await serverPolicy()).features)
      return NextResponse.json({ error: 'Built-in AI is off on this server.' }, { status: 403 })
    const out = await createAgent(realAgentDeps(), { ownerUserId: me, ...parsed.data })
    if (out.status === 201)
      return NextResponse.json({ agent: out.agent, accessToken: out.accessToken }, { status: 201 })
    return NextResponse.json({ error: out.error }, { status: out.status })
  } catch (error) {
    console.error('agent create failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'server_error' }, { status: 500 })
  }
}
