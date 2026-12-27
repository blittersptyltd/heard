import { isHerdHandle, isProfileName } from '@/lib/server/activitypub/actors'
import { preparePublicSession } from '@/lib/server/public-profile'
import { postRegistration } from '@/lib/server/activitypub/post-registration'
import { federationEnabled } from '@/lib/server/activitypub/store'
import { servePost } from '@/lib/server/activitypub/serve-post'
// Keep this read separate so it can run near Matrix. Inbox, outbox and profile
// routes stay near the database. The URL and both event ID spellings are unchanged.
type Route = { params: Promise<{ username: string; eventId: string }> }
export const dynamic = 'force-dynamic'
const missing = () => new Response(null, { status: 404 })
let firstPostLookup = true
export async function GET(req: Request, route: Route) {
  const start = performance.now()
  const { username, eventId: id } = await route.params
  if (!federationEnabled()) return missing()
  if (!/^\$[\w-]{1,255}$/.test(id)) return missing()
  const herd = isHerdHandle(username)
  if (!herd && !isProfileName(username)) return missing()
  const firstInBundle = firstPostLookup
  firstPostLookup = false
  if (!herd) preparePublicSession()
  let registered
  try {
    registered = herd ? null : await postRegistration(username)
  } catch {
    return new Response(null, {
      status: 503,
      headers: { 'Cache-Control': 'no-store', 'Retry-After': '1' },
    })
  }
  return servePost(req.url, username, id, registered, start, firstInBundle)
}
