import { federatedNote, readApproval } from '@/lib/server/activitypub/quotes'
import { publicComment } from '@/lib/server/activitypub/comments'
import { localMember } from '@/lib/server/activitypub/group-post'
import { announce, boostReference } from '@/lib/server/activitypub/boosts'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { outboxPage } from '@/lib/server/activitypub/outbox'
import { publicReply } from '@/lib/server/activitypub/persona-replies'
import { apJson, context, personaReplyNote } from '@/lib/server/activitypub/protocol'
import { actorDocument, actorPage, actorUrl, discoverActor } from '@/lib/server/activitypub/actors'
import { receive } from '@/lib/server/activitypub/inbox'
import { publicPhoto } from '@/lib/server/activitypub/source'
import {
  federationEnabled,
  pilot,
  publicKey,
  registerActor,
  signingKey,
} from '@/lib/server/activitypub/store'
import { InvalidActivity } from '@/lib/server/activitypub/transport'

type Route = { params: Promise<{ username: string; resource?: string[] }> }
export const dynamic = 'force-dynamic'
const missing = () => new Response(null, { status: 404 })
export async function GET(req: Request, route: Route) {
  const params = await route.params
  const [part, id, extra] = params.resource ?? []
  if (
    extra ||
    (id && part !== 'posts' && part !== 'replies' && part !== 'boosts' && part !== 'comments')
  )
    return missing()
  if (!federationEnabled()) return missing()
  const found = await discoverActor(params.username)
  if (!found) return missing()
  const a = found.actor
  const p = await registerActor(a)
  if (!p) return missing()
  const local = actorUrl(a.username)
  if (part === 'quote-approval') {
    const approval = await readApproval(req, a.username, p)
    return approval ? apJson(approval) : missing()
  }
  if (part === 'boosts' && id && /^[0-9a-f-]{36}$/.test(id)) {
    const { data } = await createAdminClient()
      .from('activitypub_boosts')
      .select('*')
      .eq('publisher', a.username)
      .eq('id', id)
      .maybeSingle()
      .throwOnError()
    return data && (await boostReference(data)) ? apJson(announce(data)) : missing()
  }
  if (part === 'replies' && id && a.kind !== 'Group') {
    const row = await publicReply(p, id)
    return row ? apJson({ '@context': context, ...personaReplyNote(row) }) : missing()
  }
  if (part === 'comments' && id) {
    const reply = await publicComment(a, id)
    return reply ? apJson({ '@context': context, ...reply.object }) : missing()
  }
  if (part === 'posts' && id) {
    const post = await publicPhoto(a.room_id, id, 0, a)
    return post
      ? apJson({
          '@context': context,
          ...(await federatedNote(
            post,
            local,
            actorPage(a),
            a.kind === 'Group' ? actorUrl(localMember(post.author)!) : local,
          )),
        })
      : missing()
  }
  if (part && part !== 'outbox' && part !== 'followers') return missing()
  if (part === 'followers')
    return apJson({
      '@context': context,
      id: local + '/followers',
      type: 'OrderedCollection',
      orderedItems: [],
    })
  if (part === 'outbox') {
    const url = new URL(req.url)
    const cursor = url.searchParams.get('page')
    const outbox = local + '/outbox'
    if (!cursor)
      return apJson({
        '@context': context,
        id: outbox,
        type: 'OrderedCollection',
        first: outbox + '?page=first',
      })
    try {
      const page = await outboxPage(a, cursor)
      return page ? apJson(page) : missing()
    } catch {
      return new Response(null, { status: 503 })
    }
  }
  return apJson(actorDocument(a, found.profile, publicKey(await signingKey(p))))
}
export async function POST(req: Request, route: Route) {
  const params = await route.params
  if (params.resource?.join('/') !== 'inbox' || !(await pilot(params.username))) return missing()
  try {
    return await receive(req, params.username)
  } catch (error) {
    if (
      error instanceof InvalidActivity ||
      error instanceof SyntaxError ||
      error instanceof TypeError
    )
      return new Response(null, { status: 400 })
    return new Response(null, { status: 503 })
  }
}
