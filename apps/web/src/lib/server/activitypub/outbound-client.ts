import 'server-only'
import type { NextRequest } from 'next/server'
import { whoIs } from '../matrix-auth'
import { matrixGet, requestPilotCheck } from '../public-profile'
import { type ActorRoom, actorUrl, isProfileName } from './actors'
import { configuredPeer } from './peer-routing'
import { domain } from './protocol'
import { localMember } from './group-post'
import {
  runOutbound,
  postRevision,
  outboundCommand,
  type VerifiedPost,
  type StartResult,
} from './outbound'
import { FederationHttpError, remoteUrl, sendSigned, signedHeaders } from './transport'

function mode() {
  if (process.env.HEARD_OUTBOUND_WORKER === '0') return
  if (process.env.HEARD_LOCAL_ONLY === '0') return 'local'
  if (
    domain === 'heardme.app' &&
    process.env.VERCEL_ENV === 'production' &&
    process.env.HEARD_FEDERATION_PILOT === 'braddown'
  )
    return 'hosted'
}

async function invoke(command: unknown, req?: NextRequest) {
  const parsed = outboundCommand.safeParse(command)
  const runtime = mode()
  if (!parsed.success || !runtime) return
  const q = parsed.data
  if (runtime === 'local')
    return runOutbound(q, {
      identify: () => (req ? whoIs(req) : Promise.resolve(null)),
      session: async () => matrixGet,
    })
  const body = JSON.stringify(q)
  if (Buffer.byteLength(body) > 131072) return
  const start = performance.now()
  const response = await requestPilotCheck(
    body,
    false,
    req?.headers.get('authorization') ?? undefined,
  )
  if (!response) return
  if (!response.ok) {
    await response.body?.cancel()
    throw Error('Worker unavailable')
  }
  const receipt = await response.json()
  if (receipt.id !== q.id || !('result' in receipt)) throw Error('Mismatched outbound response')
  if (q.step !== 'deliver' && Number.isFinite(receipt.ms)) {
    const edge = response.headers.get('x-railway-edge')
    console.info('Federation worker timing', {
      step: q.step,
      region: process.env.VERCEL_REGION,
      edge: edge && /^[a-z0-9]{3,8}$/.test(edge) ? edge : 'unknown',
      workerMs: receipt.ms,
      totalMs: Math.round(performance.now() - start),
    })
  }
  return receipt as Awaited<ReturnType<typeof runOutbound>>
}

// A failed read can run through the full legacy verifier. A definitive
// denial (including an absent public profile) must never be retried.
export async function startOutbound(
  req: NextRequest,
  post?: { room: string; event: string },
): Promise<StartResult | undefined> {
  if (!mode()) return
  try {
    const hint = localMember(req.headers?.get('x-heard-user') ?? '') ?? undefined
    const reply = await invoke(
      { op: 'outbound', id: crypto.randomUUID(), step: 'start', hint, post },
      req,
    )
    if (!reply) return
    const r = reply.result
    if (!r || typeof r !== 'object') throw Error('Invalid receipt')
    if (!r.user) return { user: null, actor: null, post: null }
    if (
      r.actor &&
      (localMember(r.user) !== r.actor.username || (post && r.actor.room_id !== post.room))
    )
      throw Error('Unmatched actor')
    if (r.post && (!post || !r.actor || r.post.eventId !== post.event || r.post.author !== r.user))
      throw Error('Unmatched publication')
    return r
  } catch {
    console.warn('Outbound worker read unavailable')
    return
  }
}

export function workerEligible(a?: ActorRoom): a is ActorRoom {
  return !!mode() && !!a && a.kind !== 'Group' && a.room_id.startsWith('!')
}

// Use only canonical personal inboxes on explicitly configured peers.
// The hint selects a handler. It grants no access or sender identity.
function directPeer(url: URL) {
  const name = /^\/ap\/([^/]+)\/inbox$/.exec(url.pathname)?.[1]
  return (
    !!name && isProfileName(name) && url.href === url.origin + url.pathname && configuredPeer(url)
  )
}

// Return undefined only BEFORE handing off a write. A lost acknowledgement
// leaves the durable job due for retry with its original ActivityPub ID.
export async function dispatchOutbound(
  a: ActorRoom,
  inbox: string,
  key: string,
  activity: object,
  post?: { snapshot: VerifiedPost; since: number },
) {
  if (!workerEligible(a)) return
  const url = remoteUrl(inbox)
  const direct = directPeer(url)
  const start = performance.now()
  const headers = signedHeaders(
    url,
    key,
    Buffer.from(JSON.stringify(activity)),
    actorUrl(a.username) + '#main-key',
  )
  const reply = await invoke({
    op: 'outbound',
    id: crypto.randomUUID(),
    ...(direct
      ? { step: 'verify' }
      : { step: 'deliver', inbox, headers: Object.fromEntries(headers) }),
    actor: a,
    activity,
    publication: post
      ? { event: post.snapshot.eventId, since: post.since, revision: postRevision(post.snapshot) }
      : undefined,
  })
  if (!reply) return
  if (reply.result === 'denied') return 'denied'
  if (direct) {
    if (reply.result !== 'verified') throw Error('Unverified peer delivery')
    headers.set('x-heard-route', 'direct-v1')
    const ready = performance.now()
    await sendSigned(inbox, activity, headers)
    console.info('Heard peer delivery', {
      prepareMs: Math.round(ready - start),
      roundTripMs: Math.round(performance.now() - ready),
    })
    return 'accepted'
  }
  if (reply.result === 'gone') throw new FederationHttpError(410)
  if (reply.result !== 'accepted') throw Error('Outbound retry required')
  return 'accepted'
}
