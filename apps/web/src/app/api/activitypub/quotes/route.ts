import { checkPublication, visiblePosts } from '@/lib/server/automation'
import { postWarnings, warningFields } from '@/lib/post-metadata'
import { postQuote } from '@/lib/post-metadata'
import { type NextRequest } from 'next/server'
import { z } from 'zod'
import { publicAuthorIdentity } from '@/lib/server/public-profile'
import { whoIs } from '@/lib/server/matrix-auth'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'
import { actorUrl, discoverActor } from '@/lib/server/activitypub/actors'
import { localPublicMediaUrl, publicLinkPreview } from '@/lib/server/activitypub/source'
import { localMember } from '@/lib/server/activitypub/group-post'
import { registerActor } from '@/lib/server/activitypub/store'
import { quoteSource } from '@/lib/server/activitypub/quotes'

const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })

const mediaUrl = (mxc: string) => '/api/public-media?mxc=' + encodeURIComponent(mxc)
export async function GET(req: NextRequest) {
  const params = Object.fromEntries(req.nextUrl.searchParams)
  const ref = postQuote(params)
  const writer = localMember(params.writer ?? '')
  if (!ref || !writer) return missing()
  const source = await quoteSource(ref, actorUrl(writer))
  if (!source) return missing()
  const [visible] = await visiblePosts([source.post])
  if (!visible) return missing()
  const identity = await publicAuthorIdentity(source.post.author)
  const images = source.post.images.map((image) => ({
    url: mediaUrl(image.url),
    alt: image.description ?? '',
  }))
  return Response.json(
    {
      author: source.post.author,
      ...identity,
      ...postWarnings(visible),
      body: source.post.body,
      href: source.href,
      images,
      image: images[0], // Clients already open on the previous build read this field.
      videos: source.post.videos?.map((video) => ({
        url: mediaUrl(video.url),
        poster: localPublicMediaUrl(video.thumbnailUrl),
      })),
      preview: publicLinkPreview(source.post.linkPreview),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

const input = z.object({
  ...warningFields,
  body: z.string().trim().min(1).max(25000),
  transaction: z.uuid(),
  original: z.unknown(),
})
export async function PUT(req: NextRequest) {
  const me = await whoIs(req)
  const writer = me && localMember(me)
  if (!writer) return new Response(null, { status: 401 })
  const parsed = input.safeParse(await req.json().catch(() => null))
  const ref = parsed.success && postQuote(parsed.data.original)
  if (!parsed.success || !ref) return new Response(null, { status: 400 })
  const publisher = await discoverActor(writer)
  if (!publisher || publisher.actor.kind === 'Group' || !(await registerActor(publisher.actor)))
    return new Response(null, { status: 403 })
  if (!(await quoteSource(ref, actorUrl(writer)))) return missing()
  const path =
    '/_matrix/client/v3/rooms/' +
    encodeURIComponent(publisher.actor.room_id) +
    '/send/au.heard.post/quote-' +
    parsed.data.transaction
  if (await checkPublication({ actor: me!, post: true, origin: parsed.data.disclosure }))
    return Response.json({ error: 'server_policy' }, { status: 403 })
  const response = await matrixServerFetch(path, {
    method: 'PUT',
    headers: {
      Authorization: req.headers.get('authorization')!,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      version: 1,
      body: parsed.data.body,
      ...postWarnings(parsed.data),
      quote: ref,
    }),
  })
  return new Response(null, { status: response.ok ? 204 : 503 })
}
