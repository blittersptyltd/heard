import { warmCheckPool } from '@/lib/server/public-matrix-transport'
import { actorUrl, isProfileName } from '@/lib/server/activitypub/actors'
import { discoveryId, objectId } from '@/lib/server/activitypub/protocol'
import { readRegistration, heardProduction } from '@/lib/server/activitypub/post-registration'
import { servePost } from '@/lib/server/activitypub/serve-post'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { pilotActor, pilotInbox, directChange } from '@/lib/server/activitypub/direct'
import { federationEnabled, pilot, signingKey } from '@/lib/server/activitypub/store'
import { receive } from '@/lib/server/activitypub/inbox'
import { writeInteraction } from '@/lib/server/activitypub/interactions'
import {
  remoteUrl,
  signedHeaders,
  InvalidActivity,
  signatureEnvelope,
} from '@/lib/server/activitypub/transport'
import { matrixGet, requestPilotCheck } from '@/lib/server/public-profile'
import { createAdminClient } from '@/lib/server/supabase-admin'

const message = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('post'),
    username: z.string().refine(isProfileName),
    eventId: z.string().regex(/^\$[\w-]{1,255}$/),
    literal: z.boolean(),
    web: z.boolean(),
  }),
  z.object({ op: z.literal('session'), nonce: z.uuid() }),
  z.object({ op: z.literal('recent') }),
  z.strictObject({ op: z.literal('keepalive') }),
  z.object({ op: z.literal('lookup'), actor: z.string().max(2048) }),
  z.object({
    op: z.literal('delivery'),
    headers: z.record(z.string(), z.string()),
    body: z.base64().max(87384),
    room: z.string().optional(),
  }),
])

// The profile bundle is separate from this callback. Exercise its anonymous
// path once per new Sydney instance and periodically while this pilot is active.
// The reserved name fails validation before any Matrix or profile lookup.
let nextProfileProbe = 0
async function warmProfileRoute() {
  if (
    !process.env.VERCEL_DEPLOYMENT_ID ||
    process.env.HEARD_PROFILE_WARMUP === '0' ||
    Date.now() < nextProfileProbe ||
    isProfileName('_warm')
  )
    return
  nextProfileProbe = Date.now() + 5 * 60_000
  try {
    const response = await fetch('https://heardme.app/u/_warm', {
      method: 'GET',
      headers: { 'user-agent': 'Heard-Sydney-Keepalive/1.0' },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    })
    await response.arrayBuffer()
    if (!response.ok) throw Error('Profile warm-up failed')
  } catch {
    console.warn('Profile warm-up unavailable')
  }
}

// Only server-to-server. Keep Matrix credentials on the existing outbound
// gateway channel and all signing and database keys in the web service.
export async function POST(req: Request) {
  const secret = process.env.HEARD_INBOX_SECRET
  const credential = Buffer.from(req.headers.get('authorization') ?? '')
  const expected = Buffer.from('Bearer ' + secret)
  if (
    !secret ||
    secret.length < 32 ||
    credential.length !== expected.length ||
    !timingSafeEqual(credential, expected) ||
    process.env.HEARD_FEDERATION_PILOT !== 'braddown' ||
    pilotActor !== 'https://heardme.app/ap/braddown'
  )
    return new Response(null, { status: 403 })
  try {
    const m = message.parse(await req.json())
    if (m.op === 'keepalive') {
      if (!heardProduction() || process.env.VERCEL_REGION !== 'syd1')
        return new Response(null, { status: 403 })
      const event = process.env.HEARD_FEDERATION_KEEPALIVE_EVENT
      if (!event) return new Response(null, { status: 204 })
      if (!/^[\w-]{1,255}$/.test(event)) return new Response(null, { status: 503 })
      // The gateway answers OPTIONS before any post or session lookup.
      // Only the server chooses the path. Never forward the callback credentials.
      const start = performance.now()
      const [checkMs, { response, ms }] = await Promise.all([
        warmCheckPool().catch(() => null),
        fetch(pilotActor + '/posts/$' + event, {
          method: 'OPTIONS',
          headers: { 'user-agent': 'Heard-Sydney-Keepalive/1.0' },
          redirect: 'error',
          cache: 'no-store',
          signal: AbortSignal.timeout(6500),
        }).then((response) => ({ response, ms: Math.round(performance.now() - start) })),
        warmProfileRoute(),
      ])
      if (response.status !== 204) {
        void response.body?.cancel().catch(() => {})
        return new Response(null, { status: 502 })
      }
      const edge = response.headers.get('x-vercel-id')?.match(/^([a-z0-9]{3,6})::/)?.[1]
      return Response.json(
        {
          region: process.env.VERCEL_REGION,
          edge,
          checkMs,
          status: response.status,
          ms,
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }
    if (m.op === 'post') {
      if (!heardProduction() || !federationEnabled()) return new Response(null, { status: 404 })
      const start = performance.now()
      const row = await readRegistration(m.username)
      if (row && (!row.enabled || row.kind === 'Group')) return new Response(null, { status: 404 })
      if (row && !m.web)
        return Response.json({ registration: row }, { headers: { 'Cache-Control': 'no-store' } })
      // New registrations and signed quotes stay on web. Never sign or register
      // worker-supplied content: resolve the original again under web policy.
      const url = (m.literal ? discoveryId : objectId)(m.eventId, actorUrl(m.username))
      return servePost(url, m.username, m.eventId, row, start, false)
    }
    if (m.op === 'delivery') {
      const bytes = Buffer.from(m.body, 'base64')
      if (bytes.length > 65536) return new Response(null, { status: 413 })
      const request = new Request(pilotInbox, { method: 'POST', headers: m.headers, body: bytes })
      if (m.room === undefined) return await receive(request, 'braddown')
      const change = directChange(JSON.parse(bytes.toString()))
      if (!change) throw new InvalidActivity('Not a pilot delivery')
      signatureEnvelope(request, bytes, change.p_actor, pilotActor)
      const p = await pilot('braddown')
      if (!p?.enabled || p.kind !== 'Person' || p.room_id !== m.room)
        return new Response(null, { status: 404 })
      await writeInteraction(change, p)
      return new Response(null, { status: 202 })
    }
    const p = await pilot('braddown')
    if (!p?.enabled || p.kind !== 'Person' || !p.signing_key)
      return new Response(null, { status: 404 })
    if (m.op === 'session') {
      const check = await matrixGet('/_matrix/client/v3/account/whoami')
      // Next may retain a second branch of a fetched stream. Cancelling only
      // our branch can wait indefinitely. Consume the small fixed responses.
      await check.arrayBuffer()
      if (!check.ok) throw Error('Service session unavailable')
      const pushed = await requestPilotCheck(
        JSON.stringify({ session: m.nonce, room: p.room_id }),
        true,
      )
      await pushed?.arrayBuffer()
      return new Response(null, { status: pushed?.ok ? 204 : 503 })
    }
    const key = await signingKey(p)
    const lookup = (actor: string) => ({
      actor,
      headers: Object.fromEntries(
        signedHeaders(remoteUrl(actor), key, undefined, pilotActor + '#main-key'),
      ),
    })
    if (m.op === 'lookup') return Response.json(lookup(m.actor))
    // Bound both the candidate window and the number of remote reads.
    const db = createAdminClient()
    const { data } = await db
      .from('activitypub_interactions')
      .select('event_id,actor')
      .gt('created_at', new Date(Date.now() - 6 * 3600000).toISOString())
      .eq('withdrawn', false)
      .not('event_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(24)
      .throwOnError()
    if (!data?.length) return Response.json([])
    const { data: owned } = await db
      .from('activitypub_event_actors')
      .select('event_id')
      .eq('local_actor', 'braddown')
      .in(
        'event_id',
        data.map((row) => row.event_id),
      )
      .throwOnError()
    const ids = new Set(owned?.map((row) => row.event_id))
    const actors = new Set<string>(
      data.filter((row) => ids.has(row.event_id)).map((row) => row.actor),
    )
    return Response.json([...actors].slice(0, 3).map(lookup))
  } catch (e) {
    return new Response(null, {
      status:
        e instanceof InvalidActivity || e instanceof SyntaxError || e instanceof z.ZodError
          ? 400
          : 503,
    })
  }
}
