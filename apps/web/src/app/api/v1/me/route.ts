import type { NextRequest } from 'next/server'
import { whoIsDevice } from '@/lib/server/matrix-auth'

export async function GET(req: NextRequest) {
  const device = await whoIsDevice(req)
  return Response.json(device ?? { error: 'unauthorised' }, {
    status: device ? 200 : 401,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
