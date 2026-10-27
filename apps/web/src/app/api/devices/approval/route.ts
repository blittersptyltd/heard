import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIsDevice } from '@/lib/server/matrix-auth'
import { pendingApprovals, requestApprovalAlert } from '@/lib/server/device-approval'
import { realDeviceApprovalDeps } from '@/lib/server/device-approval-deps'

async function handle(req: NextRequest) {
  const identity = await whoIsDevice(req)
  if (!identity?.deviceId) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  try {
    const deps = realDeviceApprovalDeps(req.headers.get('authorization') ?? '')
    if (req.method === 'GET')
      return NextResponse.json(
        {
          requests: await pendingApprovals(deps, identity.userId, identity.deviceId),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    if (req.method === 'DELETE') {
      const id = z.string().uuid().safeParse(req.nextUrl.searchParams.get('id'))
      if (!id.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
      await deps.resolve(identity.userId, id.data)
      return NextResponse.json({ ok: true })
    }
    const result = await requestApprovalAlert(deps, identity.userId, identity.deviceId)
    return NextResponse.json(result, { status: result.status === 'rate_limited' ? 429 : 200 })
  } catch (error) {
    console.error(
      'device approval alert failed',
      error instanceof Error ? error.message : 'unknown',
    )
    return NextResponse.json({ error: 'approval_unavailable' }, { status: 503 })
  }
}
export const GET = handle
export const POST = handle
export const DELETE = handle
