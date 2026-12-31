import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { herdRoomIdSchema } from '@heard/core/herd-content'
import { whoIs } from '@/lib/server/matrix-auth'
import {
  hermesImageIdentity,
  imageSelection,
  saveImageSelection,
} from '@/lib/server/hermes-image-grants'
import { checkHerdImageOwner } from '@/lib/server/owner-herds'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'

const input = z.strictObject({
  roomIds: z.array(herdRoomIdSchema).max(50),
  revision: z.string().uuid().nullable(),
})
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
async function handle(req: NextRequest, ctx: { params: Promise<{ agentId: string }> }) {
  try {
    const owner = await whoIs(req)
    if (!owner) return reply({ error: 'unauthorised' }, 401)
    const { agentId } = await ctx.params
    if (
      !agentId.startsWith('@ai.') ||
      agentId.length > 255 ||
      owner.startsWith('@ai.') ||
      owner.startsWith('@agent.')
    )
      return reply({ error: 'not_owner' }, 403)
    const previous = await imageSelection(agentId, owner)
    if (req.method === 'GET') {
      const identity = await hermesImageIdentity(agentId)
      const available = identity?.creator === owner
      if (!previous && !available) return reply({ available: false, roomIds: [], revision: null })
      return reply({
        available,
        roomIds: previous?.room_ids ?? [],
        revision: previous?.revision ?? null,
        changed: !!previous && available && identity?.fingerprint !== previous.fingerprint,
      })
    }
    const parsed = input.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'invalid_input' }, 400)
    const { revision } = parsed.data
    if ((previous?.revision ?? null) !== revision) return reply({ error: 'changed' }, 409)
    const roomIds = [...new Set(parsed.data.roomIds)]
    const token = req.headers.get('authorization')!.slice(7).trim()
    let fingerprint = null
    // Clearing permission must still work after disconnection or a change of manager.
    if (roomIds.length) {
      const identity = await hermesImageIdentity(agentId)
      if (identity?.creator !== owner) return reply({ error: 'not_connected' }, 403)
      if (previous && previous.fingerprint !== identity.fingerprint)
        return reply({ error: 'changed' }, 409)
      fingerprint = identity.fingerprint
      const deps = ownerAccessDeps()
      for (let i = 0; i < roomIds.length; i += 5) {
        const reason = (
          await Promise.all(
            roomIds.slice(i, i + 5).map((id) => checkHerdImageOwner(deps, token, owner, id)),
          )
        ).find(Boolean)
        if (reason) return reply({ error: reason }, 403)
      }
    }
    const ok = await saveImageSelection(agentId, owner, revision, roomIds, fingerprint, token)
    return ok ? reply({ saved: true }) : reply({ error: 'changed' }, 409)
  } catch {
    return reply({ error: 'permissions_unavailable' }, 503)
  }
}
export { handle as GET, handle as POST }
