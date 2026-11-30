import {
  apJson,
  actor,
  domain,
  finger,
  profileUrl,
  username,
} from '@/lib/server/activitypub/protocol'
import { pilot } from '@/lib/server/activitypub/store'
import { visibleRoom } from '@/lib/server/activitypub/source'

export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  const resource = new URL(req.url).searchParams.get('resource')
  if (!resource || !['acct:' + username + '@' + domain, actor, profileUrl].includes(resource))
    return new Response(null, { status: 404 })
  const p = await pilot()
  if (!p?.enabled || !(await visibleRoom(p.room_id))) return new Response(null, { status: 404 })
  return apJson(finger(), 'application/jrd+json')
}
