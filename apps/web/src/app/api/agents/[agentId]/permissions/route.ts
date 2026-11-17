import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { realAgentDeps } from '@/lib/server/agent-deps'
import { setPostAsOwner } from '@/lib/server/agents'
import { checkOwnerHerd } from '@/lib/server/owner-herds'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
const BODY = z
  .object({
    canPostAsOwner: z.boolean(),
    canPostInAnyHerd: z.boolean().optional(),
    ownerHerdIds: z
      .array(
        z
          .string()
          .max(255)
          .regex(/^![^\s:]+:[^\s]+$/),
      )
      .max(50),
    canUpdateOwnerProfile: z.boolean(),
    accessToken: z.string().trim().min(1).max(4096).optional(),
    deviceId: z.string().trim().min(1).max(256).nullable().optional(),
    dedicated: z.boolean().optional(),
  })
  .strict()
export async function POST(req: NextRequest, ctx: { params: Promise<{ agentId: string }> }) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed = BODY.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const { agentId } = await ctx.params
    const deps = realAgentDeps()
    const row = await deps.get(agentId)
    if (!row || row.owner_user_id !== me)
      return NextResponse.json({ error: 'not_owner' }, { status: 403 })
    const ownerToken = (req.headers.get('authorization') ?? '').slice(7)
    const publishDeps = ownerAccessDeps()
    for (const id of parsed.data.ownerHerdIds) {
      // Existing inaccessible grants can be retained or removed; new ones must be valid now.
      if ((row.owner_herd_ids ?? []).includes(id)) continue
      const herd = await checkOwnerHerd(publishDeps, ownerToken, me, id)
      if (herd.reason) return NextResponse.json({ error: herd.reason, roomId: id }, { status: 403 })
    }
    const out = await setPostAsOwner(deps, {
      ...parsed.data,
      enabled: parsed.data.canPostAsOwner,
      actorUserId: me,
      agentUserId: agentId,
    })
    return NextResponse.json(out.status === 200 ? { agent: out.agent } : { error: out.error }, {
      status: out.status,
    })
  } catch {
    return NextResponse.json({ error: 'permissions_unavailable' }, { status: 503 })
  }
}
