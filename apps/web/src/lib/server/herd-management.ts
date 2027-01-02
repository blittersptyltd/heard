import 'server-only'
import { disclosureSchema, preserveDisclosure } from '@/lib/post-metadata'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { directoryInput } from './group-directory'
import { assistantIdentity, ownerCredential, type ImageAccessDeps } from './owner-access'
import { joinedHerd, checkOwnerHerd } from './owner-herds'
import { ownerRevision, readHerdPost } from './read-herd-post'
import { matrix, prepareImages, uploadPostImages } from './post-as-owner'

const herdId = directoryInput.shape.roomId
const eventId = z
  .string()
  .regex(/^\$[^\s/]+$/)
  .max(512)
const reason = z.string().trim().min(1).max(250)
export const herdCommand = z.discriminatedUnion('action', [
  z.strictObject({
    herdId,
    action: z.literal('publish'),
    text: z.string().trim().min(1).max(25000),
  }),
  z.strictObject({ herdId, action: z.literal('read'), eventId }),
  z
    .strictObject({
      herdId,
      action: z.literal('edit'),
      disclosure: disclosureSchema.optional(),
      eventId,
      text: z.string().trim().min(1).max(25000).optional(),
      images: z
        .array(
          z.strictObject({
            base64: z.string().min(1).max(2_000_000),
            mimetype: z.string().max(100).optional(),
            width: z.number().int().positive().max(20000).optional(),
            height: z.number().int().positive().max(20000).optional(),
          }),
        )
        .min(1)
        .max(6)
        .optional(),
    })
    .refine((value) => value.text !== undefined || value.images !== undefined),
  z.strictObject({
    herdId,
    action: z.literal('details'),
    ...directoryInput.pick({ name: true, description: true, tags: true }).partial().shape,
  }),
  z.strictObject({ herdId, action: z.literal('rules'), rules: z.string().trim().max(5000) }),
  z.strictObject({
    herdId,
    action: z.literal('members'),
    operation: z.enum(['invite', 'remove']),
    userId: z
      .string()
      .regex(/^@[^\s/:]+:[^\s/]+$/)
      .max(255),
    reason,
  }),
  z.strictObject({ herdId, action: z.literal('moderate'), eventId, reason }),
])
type Command = z.infer<typeof herdCommand>
type Details = Omit<Extract<Command, { action: 'details' }>, 'action' | 'herdId'>
export interface ManagementDeps extends ImageAccessDeps {
  saveDetails(id: string, owner: string, patch: Details): Promise<boolean>
  saveRules(id: string, owner: string, rules: string): Promise<boolean>
}

export async function manageHerd(deps: ManagementDeps, agentToken: string, input: Command) {
  const identity = await assistantIdentity(deps, agentToken, true)
  if (identity.status !== 200) return identity
  const { row } = identity
  const { herdId, action } = input
  if (action === 'read') return readHerdPost(deps, row, herdId, input.eventId)
  const denied = { status: 403, error: 'grant_off' }
  if (
    !('personaRevision' in row) ||
    !row.personaRevision ||
    !row.permissions[action]?.includes(herdId)
  )
    return denied
  if (
    (action === 'publish' || action === 'edit') &&
    (await deps.checkPublication?.({
      actor: row.matrix_user_id,
      service: true,
      post: action === 'edit',
      origin: input.action === 'edit' ? input.disclosure : undefined,
    }))
  )
    return { status: 403, error: 'server_policy' }
  const token = await ownerCredential(deps, row)
  if (!token) return { status: 403, error: 'publish_unavailable' }
  const owner = row.owner_user_id
  const herd = await joinedHerd(deps, token, owner, herdId)
  if (!herd || herd.creator !== owner || herd.encrypted)
    return { status: 403, error: 'herd_unavailable' }
  const room = '/_matrix/client/v3/rooms/' + encodeURIComponent(herdId)
  const current = async () => {
    const fresh = await deps.hermesArtwork?.(row.matrix_user_id)
    return (
      fresh?.personaRevision === row.personaRevision &&
      fresh?.owner_user_id === owner &&
      fresh.permissions[action]?.includes(herdId)
    )
  }
  const write = async (method: 'POST' | 'PUT', path: string, body: unknown) => {
    if (!(await current())) return null
    const response = await matrix(deps, token, room + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return response?.ok ? response.json().catch(() => null) : null
  }
  const done = (eventId?: string) => ({
    status: 200,
    result: { herdId, action, applied: true, ...(eventId ? { eventId } : {}) },
  })
  const unknown = { status: 502, error: 'change_unverified' }
  const invalid = { status: 400, error: 'invalid_input' }
  if (action === 'publish') {
    const check = await checkOwnerHerd(deps, token, owner, herdId, { body: input.text }, 'creator')
    if (check.reason) return { status: 403, error: check.reason }
    if (!(await current())) return denied
    return {
      status: 200,
      result: { herdId, action, name: check.name, canPost: true, published: false },
    }
  }
  if (action === 'rules') {
    if (!(await current())) return denied
    return (await deps.saveRules(herdId, owner, input.rules)) ? done() : unknown
  }
  if (action === 'details') {
    const { name, description, tags } = input
    if (name === undefined && description === undefined && tags === undefined) return invalid
    if (
      name &&
      name !== herd.name &&
      !(await write('PUT', '/state/m.room.name/', { name }))?.event_id
    )
      return unknown
    if (!(await current())) return unknown
    return (await deps.saveDetails(herdId, owner, { name, description, tags })) ? done() : unknown
  }
  if (action === 'members') {
    const power = herd.state('m.room.power_levels')
    const id = input.userId
    const membership = herd.state('m.room.member', id)?.membership
    if (
      !power ||
      id === owner ||
      id === row.matrix_user_id ||
      (power.users?.[id] ?? power.users_default ?? 0) > 0 ||
      (input.operation === 'invite'
        ? ['join', 'invite', 'ban'].includes(membership)
        : !['join', 'invite'].includes(membership))
    )
      return { status: 403, error: 'protected_member' }
    return (await write('POST', input.operation === 'invite' ? '/invite' : '/kick', {
      user_id: id,
      reason: input.reason,
    }))
      ? done()
      : unknown
  }
  if (action === 'moderate') {
    const res = await matrix(deps, token, room + '/event/' + encodeURIComponent(input.eventId))
    const event = res?.ok ? await res.json().catch(() => null) : null
    if (
      !event ||
      event.room_id !== herdId ||
      event.event_id !== input.eventId ||
      event.state_key !== undefined ||
      event.unsigned?.redacted_because ||
      typeof event.content?.body !== 'string' ||
      event.content['m.relates_to']?.rel_type === 'm.replace'
    )
      return invalid
    const post = event.type === 'au.heard.post'

    const comment =
      event.type === 'm.room.message' && event.content['m.relates_to']?.rel_type === 'm.thread'
    if ((!post && !comment) || event.sender === owner) return invalid
    const result = await write(
      'PUT',
      '/redact/' + encodeURIComponent(input.eventId) + '/' + crypto.randomUUID(),
      { reason: input.reason },
    )
    return result?.event_id ? done(result.event_id) : unknown
  }

  const revision = () => ownerRevision(deps, token, owner, herdId, input.eventId)
  const previous = await revision()
  if (!previous) return { status: 404, error: 'post_unavailable' }
  const body = input.text ?? previous.parsed.data.body
  const prior = { ...previous.parsed.data.disclosure }
  if (input.images) delete prior.aiMedia
  const content: Record<string, unknown> & { body: string } = {
    ...previous.content,
    version: 1,
    body,
    via: { agentUserId: row.matrix_user_id },
    disclosure: {
      ...preserveDisclosure(prior, input.disclosure),
      assistant: true,
      automated: true,
    },
  }
  if (body !== previous.parsed.data.body) delete content.preview
  if (input.images && previous.parsed.data.videos?.length) return invalid
  const checked = await checkOwnerHerd(
    deps,
    token,
    owner,
    herdId,
    {
      ...content,
      ...(input.images ? { images: input.images } : {}),
    },
    'creator',
  )
  if (checked.reason) return { status: 403, error: checked.reason }
  if (input.images) {
    const prepared = prepareImages(input.images, owner)
    if (!prepared.ok) return { status: 400, error: 'invalid_image' }
    if (!(await current())) return denied
    const images = await uploadPostImages(deps, token, prepared.images)
    if (!images) return { status: 502, error: 'upload_failed' }
    content.images = images
    // Uploads can take time. Don't overwrite a newer edit while adding media.
    if ((await revision())?.id !== previous.id) return { status: 409, error: 'post_changed' }
  }
  if (
    await deps.checkPublication?.({
      actor: row.matrix_user_id,
      service: true,
      post: true,
      origin: content.disclosure as typeof input.disclosure,
    })
  )
    return { status: 403, error: 'server_policy' }
  const result = await write('PUT', '/send/au.heard.post/' + crypto.randomUUID(), {
    ...content,
    'm.new_content': content,
    'm.relates_to': { rel_type: 'm.replace', event_id: input.eventId },
  })
  if (!result?.event_id) return unknown
  // Only return the outcome of the comparison, even for edit-only grants.
  const saved = await ownerRevision(
    deps,
    token,
    owner,
    herdId,
    input.eventId,
    AbortSignal.timeout(5000),
  ).catch(() => null)
  const editCheck =
    !saved || saved.id !== result.event_id
      ? 'unverified'
      : isDeepStrictEqual(saved.content, content)
        ? 'verified'
        : 'mismatch'
  return {
    status: 200,
    result: { ...done(result.event_id).result, originalEventId: input.eventId, editCheck },
  }
}
