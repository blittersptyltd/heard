import { actorUrl, isProfileName } from '@/lib/server/activitypub/actors'
import { heardProduction, readRegistration } from '@/lib/server/activitypub/post-registration'
import { discoveryId, objectId } from '@/lib/server/activitypub/protocol'
import { servePost } from '@/lib/server/activitypub/serve-post'
import { federationEnabled } from '@/lib/server/activitypub/store'

type Route = { params: Promise<{ profile: string; form: string; event: string }> }
export const dynamic = 'force-dynamic'

// This route is public even when called without the rewrite. Neither a
// signature header nor a routing hint is evidence that a post is visible.
export async function GET(req: Request, route: Route) {
  const start = performance.now()
  const { profile, form, event } = await route.params
  const missing = () => new Response(null, { status: 404 })
  if (
    !heardProduction() ||
    !process.env.HEARD_DIRECT_PEERS?.trim() ||
    req.headers.get('x-heard-route') !== 'direct-v1' ||
    !req.headers.get('signature') ||
    !federationEnabled() ||
    !isProfileName(profile) ||
    (form !== 'literal' && form !== 'encoded') ||
    !/^[\w-]{1,255}$/.test(event)
  )
    return missing()
  try {
    const row = await readRegistration(profile)
    if (row && (!row.enabled || row.kind === 'Group')) return missing()
    const id = '$' + event
    const url = (form === 'literal' ? discoveryId : objectId)(id, actorUrl(profile))
    return await servePost(url, profile, id, row, start, false, true)
  } catch {
    return new Response(null, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '1' },
    })
  }
}
