import 'server-only'
import { z } from 'zod'
import { directoryInput } from './group-directory'
import { assistantIdentity, ownerCredential, type ImageAccessDeps } from './owner-access'
import { joinedHerd, checkOwnerHerd } from './owner-herds'
import { readHerdPost } from './read-herd-post'
import { matrix } from './post-as-owner'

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
  z.strictObject({
    herdId,
    action: z.literal('edit'),
    eventId,
    text: z.string().trim().min(1).max(25000),
  }),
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
  if (action === 'moderate') {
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
  if (!post || event.sender !== owner) return { status: 403, error: 'not_owner_post' }
  // Preserve the latest revision's attachments and warnings, never copy arbitrary caller fields.
  const latest = event.unsigned?.['m.relations']?.['m.replace']
  const previous = latest ? latest.content?.['m.new_content'] : event.content
  if (!previous || (latest && latest.sender !== owner)) return invalid
  const rest = { ...previous }
  delete rest.preview
  const content = { ...rest, body: input.text, via: { agentUserId: row.matrix_user_id } }
  const checked = await checkOwnerHerd(deps, token, owner, herdId, content, 'creator')
  if (checked.reason) return { status: 403, error: checked.reason }
  const result = await write('PUT', '/send/au.heard.post/' + crypto.randomUUID(), {
    ...content,
    'm.new_content': content,
    'm.relates_to': { rel_type: 'm.replace', event_id: input.eventId },
  })
  return result?.event_id ? done(result.event_id) : unknown
}
