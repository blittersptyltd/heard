import { apJson, domain, origin } from '@/lib/server/activitypub/protocol'
import { actorPage, herdHandle, discoverActor, webfinger } from '@/lib/server/activitypub/actors'
import { federationEnabled, pilot } from '@/lib/server/activitypub/store'

export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  if (!federationEnabled()) return new Response(null, { status: 404 })
  const resource = new URL(req.url).searchParams.get('resource') ?? ''
  let name =
    resource.startsWith('acct:') && resource.endsWith('@' + domain)
      ? resource.slice(5, -domain.length - 1)
      : [origin + '/ap/', origin + '/u/'].some((prefix) => resource.startsWith(prefix))
        ? resource.split('/').at(-1)
        : undefined
  if (!name && resource.startsWith(origin + '/g/')) {
    try {
      const room = decodeURIComponent(resource.slice((origin + '/g/').length))
      if (/^![^/\s]{1,254}$/.test(room)) name = herdHandle(room)
    } catch {
      return new Response(null, { status: 404 })
    }
  }
  if (!name) return new Response(null, { status: 404 })
  const found = await discoverActor(name)
  if (!found || (await pilot(name))?.enabled === false) return new Response(null, { status: 404 })
  return apJson(webfinger(name, actorPage(found.actor)), 'application/jrd+json')
}
