import 'server-only'
import { z } from 'zod'
import { ownerCredential, type ImageAccessDeps } from './owner-access'
import type { AgentRow } from './agents'
import type { hermesArtwork } from './hermes-image-grants'
import { checkOwnerHerd } from './owner-herds'
import { matrix } from './post-as-owner'
import { latestPostRevision, resolvePublicPosts, type PublicEvent } from './public-profile'

type Assistant = AgentRow | NonNullable<Awaited<ReturnType<typeof hermesArtwork>>>

function canRead(row: Assistant, herdId: string) {
  if ('personaRevision' in row)
    return !!row.personaRevision && row.permissions.publish?.includes(herdId)
  return !row.revoked_at && (row.can_post_in_any_herd || row.owner_herd_ids?.includes(herdId))
}

const revision = z.object({
  event_id: z.string(),
  room_id: z.string().optional(),
  type: z.literal('au.heard.post'),
  sender: z.string(),
  origin_server_ts: z.number().int(),
  state_key: z.never().optional(),
  unsigned: z.object({ redacted_because: z.unknown().optional() }).optional(),
  content: z.record(z.string(), z.unknown()),
})

// Read by the original publish receipt, never by searching the owner's timeline.
export async function readHerdPost(
  deps: ImageAccessDeps,
  row: Assistant,
  herdId: string,
  eventId: string,
) {
  const denied = { status: 403, error: 'grant_off' }
  if (!canRead(row, herdId)) return denied
  const token = await ownerCredential(deps, row)
  if (!token) return { status: 403, error: 'publish_unavailable' }
  const owner = row.owner_user_id
  const agent = row.matrix_user_id
  const hermes = 'personaRevision' in row
  const check = await checkOwnerHerd(
    deps,
    token,
    owner,
    herdId,
    undefined,
    hermes ? 'creator' : 'delegate',
  )
  if (check.reason) return { status: 403, error: check.reason }

  const history = await ownerPostHistory(deps, token, owner, herdId, eventId, agent)
  if (!('events' in history)) return history
  const { events } = history
  const uncertain = { status: 502, error: 'post_unverified' }
  const post = resolvePublicPosts(events, owner, false)[0]
  if (!post || post.eventId !== eventId) return uncertain

  const fresh = hermes ? await deps.hermesArtwork?.(agent) : await deps.get(agent)
  if (
    !fresh ||
    fresh.matrix_user_id !== agent ||
    fresh.owner_user_id !== owner ||
    (hermes && (!('personaRevision' in fresh) || fresh.personaRevision !== row.personaRevision)) ||
    fresh.owner_publish_token_ciphertext !== row.owner_publish_token_ciphertext ||
    !canRead(fresh, herdId)
  )
    return denied
  return {
    status: 200,
    result: {
      action: 'read',
      herdId,
      eventId,
      author: owner,
      publishedAt: post.ts,
      editedAt: post.editedAt,
      format: 'markdown',
      text: post.body,
      images: post.images,
      contentWarning: post.contentWarning,
      sensitive: post.sensitive === true,
    },
  }
}

// Callers must check the appropriate read or edit grant first. Editing as owner
// does not give the assistant read access to posts by other agents.
async function ownerPostHistory(
  deps: ImageAccessDeps,
  token: string,
  owner: string,
  herdId: string,
  eventId: string,
  agent?: string,
  signal?: AbortSignal,
) {
  const room = '/rooms/' + encodeURIComponent(herdId)
  const id = encodeURIComponent(eventId)
  const get = (path: string) =>
    matrix(deps, token, '/_matrix/client/' + path, { cache: 'no-store', signal })
  const unavailable = { status: 404, error: 'post_unavailable' }
  const uncertain = { status: 502, error: 'post_unverified' }
  const res = await get('v3' + room + '/event/' + id)
  if (!res?.ok) return res?.status === 404 || res?.status === 403 ? unavailable : uncertain
  const original = revision.safeParse(await res.json().catch(() => null)).data
  if (
    !original ||
    original.room_id !== herdId ||
    original.event_id !== eventId ||
    original.sender !== owner ||
    original.unsigned?.redacted_because ||
    original.content['m.relates_to'] !== undefined ||
    (agent !== undefined &&
      !z.object({ agentUserId: z.literal(agent) }).safeParse(original.content.via).success)
  )
    return unavailable

  // A single event response can omit bundled edits. Use the feed's own resolution
  // rules and fail closed if the complete edit history can't be verified.
  const relation = z.object({ rel_type: z.literal('m.replace'), event_id: z.literal(eventId) })
  const events: PublicEvent[] = [original]
  let next: string | undefined
  for (let page = 0; page < 5; page++) {
    const query = new URLSearchParams({ dir: 'b', limit: '100' })
    if (next) query.set('from', next)
    const res = await get('v1' + room + '/relations/' + id + '/m.replace/au.heard.post?' + query)
    if (!res?.ok) return uncertain
    const data = await res.json().catch(() => null)
    if (!Array.isArray(data?.chunk)) return uncertain
    for (const item of data.chunk) {
      const edit = revision.safeParse(item).data
      if (!edit || (edit.room_id !== undefined && edit.room_id !== herdId)) return uncertain
      if (edit.unsigned?.redacted_because || edit.sender !== owner) continue
      if (!relation.safeParse(edit.content['m.relates_to']).success) return uncertain
      events.push(edit)
    }
    if (data.next_batch == null) {
      next = undefined
      break
    }
    if (typeof data.next_batch !== 'string' || !data.next_batch || next === data.next_batch)
      return uncertain
    next = data.next_batch
  }
  if (next) return uncertain
  return { original, events }
}

export async function ownerRevision(
  deps: ImageAccessDeps,
  token: string,
  owner: string,
  herdId: string,
  eventId: string,
  signal?: AbortSignal,
) {
  const history = await ownerPostHistory(deps, token, owner, herdId, eventId, undefined, signal)
  if (!('events' in history)) return null
  return latestPostRevision(history.original, history.events)
}
