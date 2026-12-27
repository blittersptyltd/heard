import { deliverRemoteActions } from '@/lib/server/activitypub/remote-actions'
import { runHistory } from '@/lib/server/activitypub/history'
import { runSubscriptions } from '@/lib/server/activitypub/subscriptions'
import { deliverBoosts } from '@/lib/server/activitypub/boosts'
import { runReplyWorker } from '@/lib/server/activitypub/persona-replies'
import { runWorker } from '@/lib/server/activitypub/worker'
import { serverEnv } from '@/lib/server/env'
export const maxDuration = 120
export async function GET(req: Request) {
  const secret = serverEnv().CRON_SECRET
  if (!secret || req.headers.get('authorization') !== 'Bearer ' + secret)
    return new Response(null, { status: 401 })
  const [photos, replies, boosts, subscriptions, history, actions] = await Promise.allSettled([
    runWorker(),
    runReplyWorker(),
    deliverBoosts(),
    runSubscriptions(),
    runHistory(),
    deliverRemoteActions(),
  ])
  if (
    photos.status === 'rejected' ||
    replies.status === 'rejected' ||
    boosts.status === 'rejected' ||
    subscriptions.status === 'rejected' ||
    history.status === 'rejected' ||
    actions.status === 'rejected'
  )
    return new Response(null, { status: 503 })
  return Response.json(
    {
      ...photos.value,
      replies: replies.value,
      boosts: boosts.value,
      subscriptions: subscriptions.value,
      history: history.value,
      actions: actions.value,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
