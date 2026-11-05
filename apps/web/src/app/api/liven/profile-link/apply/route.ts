import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
import { prepareLivenApply } from '@/lib/server/liven-apply'
const headers = { 'Cache-Control': 'no-store' }
export async function POST(req: NextRequest) {
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404, headers })
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    const body = await req.text()
    if (body.length > 8192) throw new Error('Invalid request')
    return NextResponse.json(await prepareLivenApply(deps, actor, JSON.parse(body)), { headers })
  } catch {
    return NextResponse.json(
      { error: 'Unable to apply this preview. Check that it is current and try again.' },
      { status: 409, headers },
    )
  }
}
/** The authenticated encrypted client reports completion only after reading its writes back. */
export async function PATCH(req: NextRequest) {
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404, headers })
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    const input = z
      .strictObject({ operationId: z.uuid(), success: z.boolean(), attemptId: z.uuid() })
      .parse(await req.json())
    const operation = await deps.store.operation(actor, input.operationId)
    if (!operation) throw new Error('Operation unavailable')
    const preview = await import('@/lib/server/liven-preview').then(({ loadLivenPreview }) =>
      loadLivenPreview(deps, actor, operation.intent_id),
    )
    if (preview.targetUserId !== actor) throw new Error('Connector receipt required')
    await deps.store.finishOperation(actor, input.operationId, input.success, input.attemptId)
    return NextResponse.json({ recorded: true }, { headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not record profile update.' },
      { status: 409, headers },
    )
  }
}
