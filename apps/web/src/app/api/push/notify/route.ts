import { NextResponse, type NextRequest } from 'next/server'
import { handleNotify, type MatrixNotification } from '@/lib/server/push'
import { realPushDeps } from '@/lib/server/push-deps'

/** The homeserver calls this for every push. It carries room and event ids only (event_id_only). */
export async function POST(req: NextRequest): Promise<NextResponse> {
  const body = (await req.json().catch(() => null)) as MatrixNotification | null
  if (!body?.notification || !Array.isArray(body.notification.devices)) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  }
  try {
    return NextResponse.json(await handleNotify(realPushDeps(), body))
  } catch (error) {
    console.error('push notify failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ rejected: [] }, { status: 200 })
  }
}
