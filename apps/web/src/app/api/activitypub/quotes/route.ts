import { postQuote } from '@heard/core/post-identity'
import { type NextRequest } from 'next/server'
import { z } from 'zod'
import { publicAuthorIdentity } from '@/lib/server/public-profile'
import { whoIs } from '@/lib/server/matrix-auth'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'
import { actorUrl, discoverActor } from '@/lib/server/activitypub/actors'
import { domain } from '@/lib/server/activitypub/protocol'
import { localMember } from '@/lib/server/activitypub/group-post'
import { registerActor } from '@/lib/server/activitypub/store'
import { quoteSource } from '@/lib/server/activitypub/quotes'

const missing = () => new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })

const mediaUrl = (mxc: string) => '/api/public-media?mxc=' + encodeURIComponent(mxc)
function optionalLocalMedia(mxc?: string) {
  const prefix = 'mxc://' + domain + '/'
  return mxc?.startsWith(prefix) && /^[A-Za-z0-9_-]+$/.test(mxc.slice(prefix.length))
    ? mediaUrl(mxc)
    : undefined
}

export async function GET(req: NextRequest) {
  const params = Object.fromEntries(req.nextUrl.searchParams)
  const ref = postQuote(params)
  const writer = localMember(params.writer ?? '')
  if (!ref || !writer) return missing()
  const source = await quoteSource(ref, actorUrl(writer))
  if (!source) return missing()
  const identity = await publicAuthorIdentity(source.post.author)
  const images = source.post.images.map((image) => ({
    url: mediaUrl(image.url),
    alt: image.description ?? '',
  }))
  const preview = source.post.linkPreview
  return Response.json(
    {
      author: source.post.author,
      ...identity,
      body: source.post.body,
      href: source.href,
      images,
      image: images[0], // Clients already open on the previous build read this field.
      videos: source.post.videos?.map((video) => ({
        url: mediaUrl(video.url),
        poster: optionalLocalMedia(video.thumbnailUrl),
      })),
      ...(preview && {
        preview: {
          url: preview.url,
          title: preview.title,
          description: preview.description,
          image: optionalLocalMedia(preview.imageMxc),
        },
      }),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}

const input = z.object({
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
  const response = await matrixServerFetch(path, {
    method: 'PUT',
    headers: {
      Authorization: req.headers.get('authorization')!,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ version: 1, body: parsed.data.body, quote: ref }),
  })
  return new Response(null, { status: response.ok ? 204 : 503 })
}
