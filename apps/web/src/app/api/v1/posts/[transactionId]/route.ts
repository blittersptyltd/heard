import { isService } from '@/lib/automation'
import { checkPublication } from '@/lib/server/automation'
import { herdRoomIdSchema } from '@heard/core/herd-content'
import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { warningFields, postWarnings } from '@/lib/post-metadata'
import { discoverActor, publicGroup } from '@/lib/server/activitypub/actors'
import { localMember } from '@/lib/server/activitypub/group-post'
import { whoIs } from '@/lib/server/matrix-auth'
import { matrixServerFetch } from '@/lib/server/matrix-fetch'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
import { checkOwnerHerd } from '@/lib/server/owner-herds'

const image = z.strictObject({
  url: z
    .string()
    .max(512)
    .regex(/^mxc:\/\/[^\s/?#]+\/[^\s/?#]+$/),
  info: z.strictObject({
    mimetype: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']),
    size: z
      .number()
      .int()
      .nonnegative()
      .max(24 * 1024 * 1024),
    w: z.number().int().positive().max(20000).optional(),
    h: z.number().int().positive().max(20000).optional(),
  }),
  description: z.string().trim().max(1500).optional(),
})
const input = z
  .strictObject({
    audience: z.literal('everyone'),
    herdId: herdRoomIdSchema.optional(),
    body: z.string().trim().max(25000).default(''),
    images: z.array(image).max(6).default([]),
    allowQuotes: z.boolean().optional(),
    ...warningFields,
  })
  .refine((post) => Boolean(post.body || post.images.length))

function json(status: number, body: object, headers?: Record<string, string>) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

export async function PUT(req: NextRequest, route: { params: Promise<{ transactionId: string }> }) {
  const { transactionId } = await route.params
  if (!z.uuid().safeParse(transactionId).success) return json(400, { error: 'invalid_transaction' })
  try {
    const actor = await whoIs(req)
    const name = actor && localMember(actor)
    if (!actor || !name) return json(401, { error: 'unauthorised' })
    if (/^(ai|agent)\./.test(name)) return json(403, { error: 'use_agent_publisher' })
    if (req.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
      return json(415, { error: 'expected_json' })
    const parsed = input.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return json(400, { error: 'invalid_post' })
    const post = parsed.data
    const denied = await checkPublication({ actor, post: true, origin: post.disclosure })
    if (denied) return json(403, { error: denied })
    let roomId = post.herdId
    if (roomId) {
      if (!(await publicGroup(roomId))) return json(404, { error: 'public_herd_unavailable' })
      const token = req.headers.get('authorization')!.slice(7).trim()
      const herd = await checkOwnerHerd(
        ownerAccessDeps(),
        token,
        actor,
        roomId,
        post,
        'public-client',
      )
      if (herd.reason) return json(403, { error: herd.reason })
    } else {
      const publisher = await discoverActor(name)
      if (!publisher || publisher.actor.kind === 'Group')
        return json(403, { error: 'public_profile_required' })
      roomId = publisher.actor.room_id
    }
    const response = await matrixServerFetch(
      '/_matrix/client/v3/rooms/' +
        encodeURIComponent(roomId) +
        '/send/au.heard.post/heard-v1-' +
        transactionId,
      {
        method: 'PUT',
        headers: {
          authorization: req.headers.get('authorization')!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: 1,
          body: post.body,
          ...postWarnings(post),
          ...(isService(actor) && { disclosure: { ...post.disclosure, automated: true } }),
          ...(post.images.length && { images: post.images }),
          ...(post.allowQuotes && { allowQuotes: true }),
        }),
      },
    )
    if (response.status === 429) {
      const retry = response.headers.get('retry-after')
      return json(429, { error: 'rate_limited' }, retry ? { 'Retry-After': retry } : {})
    }
    if (response.status === 401 || response.status === 403)
      return json(response.status, { error: 'cannot_post' })
    if (!response.ok) return json(502, { error: 'homeserver_unavailable' })
    const sent = z.object({ event_id: z.string().min(1) }).parse(await response.json())
    return json(200, { eventId: sent.event_id, roomId, author: actor })
  } catch {
    return json(503, { error: 'publish_unavailable' })
  }
}
