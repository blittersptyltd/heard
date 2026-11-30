import { runReplyWorker } from '@/lib/server/activitypub/persona-replies'
import { runWorker } from '@/lib/server/activitypub/worker'
import { serverEnv } from '@/lib/server/env'
export const maxDuration = 120
export async function GET(req: Request) {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== 'Bearer ' + secret)
    return new Response(null, { status: 401 })
  const [photos, replies] = await Promise.allSettled([runWorker(), runReplyWorker()])
  if (photos.status === 'rejected' || replies.status === 'rejected')
    return new Response(null, { status: 503 })
  return Response.json(
    { ...photos.value, replies: replies.value },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
