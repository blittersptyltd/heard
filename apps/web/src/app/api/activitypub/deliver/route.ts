import { runWorker } from '@/lib/server/activitypub/worker'
import { serverEnv } from '@/lib/server/env'
export const maxDuration = 120
export async function GET(req: Request) {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== 'Bearer ' + secret)
    return new Response(null, { status: 401 })
  return Response.json(await runWorker(), { headers: { 'Cache-Control': 'no-store' } })
}
