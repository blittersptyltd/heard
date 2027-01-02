import 'server-only'
import { herdRoomIdSchema } from '@heard/core/herd-content'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { warningFields, preserveDisclosure } from '@/lib/post-metadata'
import { checkOwnerHerd } from './owner-herds'
import { matrix, whoami, type PublishDeps } from './post-as-owner'

export const manageOwnerHerdPostSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('edit'),
      ...warningFields,
      roomId: herdRoomIdSchema,
      eventId: z
        .string()
        .max(512)
        .regex(/^\$\S+$/),
      text: z.string().trim().max(25_000),
    })
    .strict(),
  z
    .object({
      action: z.literal('delete'),
      roomId: herdRoomIdSchema,
      eventId: z
        .string()
        .max(512)
        .regex(/^\$\S+$/),
    })
    .strict(),
])

/** Delegated management never grants the assistant the owner's moderation powers. */
export async function manageOwnerHerdPost(deps: PublishDeps, token: string, input: unknown) {
  const fail = (status: number, error: string) => ({ status, body: { error } })
  const parsed = manageOwnerHerdPostSchema.safeParse(input)
  if (!parsed.success) return fail(400, 'invalid_input')
  const { roomId, eventId } = parsed.data
  const agentId = await whoami(deps, token)
  if (!agentId) return fail(401, 'unauthorised')
  const row = await deps.get(agentId)
  if (!row || row.revoked_at) return fail(403, 'agent_unavailable')
  if (
    !(row.can_post_in_any_herd || row.owner_herd_ids?.includes(roomId)) ||
    !row.owner_publish_token_ciphertext
  )
    return fail(403, 'grant_off')
  let ownerToken: string
  try {
    ownerToken = deps.decrypt(row.owner_publish_token_ciphertext)
  } catch {
    return fail(403, 'publish_unavailable')
  }
  if ((await whoami(deps, ownerToken)) !== row.owner_user_id)
    return fail(403, 'publish_unavailable')
  const herd = await checkOwnerHerd(deps, ownerToken, row.owner_user_id, roomId)
  if (herd.reason) return fail(403, herd.reason)
  const base = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}`
  const response = await matrix(deps, ownerToken, `${base}/event/${encodeURIComponent(eventId)}`)
  if (!response?.ok) return fail(response?.status === 404 ? 404 : 502, 'post_unavailable')
  const event = await response.json().catch(() => null)
  if (!event || event.sender !== row.owner_user_id) return fail(403, 'not_author')
  if (
    !['au.heard.post', 'm.room.message'].includes(event.type) ||
    !event.content ||
    event.content['m.relates_to'] ||
    event.unsigned?.redacted_because ||
    !Object.keys(event.content).length
  )
    return fail(400, 'not_post')

  let path: string
  let body: Record<string, unknown>
  if (parsed.data.action === 'delete') {
    path = `${base}/redact/${encodeURIComponent(eventId)}/${randomUUID()}`
    body = { reason: `Deleted by assistant ${agentId} for owner` }
  } else {
    let currentContent = event.content
    const latestId = event.unsigned?.['m.relations']?.['m.replace']?.event_id
    if (typeof latestId === 'string') {
      const latestResponse = await matrix(
        deps,
        ownerToken,
        `${base}/event/${encodeURIComponent(latestId)}`,
      )
      if (!latestResponse?.ok) return fail(502, 'post_unavailable')
      const latest = await latestResponse.json().catch(() => null)
      if (
        latest?.sender !== event.sender ||
        latest?.type !== event.type ||
        latest?.content?.['m.relates_to']?.rel_type !== 'm.replace' ||
        latest?.content?.['m.relates_to']?.event_id !== eventId ||
        !latest?.content?.['m.new_content'] ||
        latest?.unsigned?.redacted_because
      )
        return fail(502, 'invalid_replacement')
      currentContent = latest.content['m.new_content']
    }
    const disclosure = {
      ...preserveDisclosure(currentContent.disclosure, parsed.data.disclosure),
      assistant: true,
      automated: true,
    }
    if (
      await deps.checkPublication?.({
        actor: agentId,
        service: true,
        post: true,
        origin: disclosure,
      })
    )
      return fail(403, 'server_policy')
    const content = { ...currentContent, body: parsed.data.text, disclosure }
    if (parsed.data.contentWarning !== undefined)
      content.contentWarning = parsed.data.contentWarning
    if (parsed.data.sensitive !== undefined) content.sensitive = parsed.data.sensitive
    // Legacy herd media remains attached when changing its caption.
    if (['m.image', 'm.video'].includes(content.msgtype)) {
      content[content.msgtype === 'm.video' ? 'videos' : 'images'] ??= [
        { url: content.url, file: content.file, info: content.info },
      ]
    }
    if (!content.body && !content.images?.length && !content.videos?.length)
      return fail(400, 'empty_post')
    // The new Markdown/plain-text body is authoritative; discard stale HTML.
    delete content.formatted_body
    delete content.format
    const allowed = await checkOwnerHerd(deps, ownerToken, row.owner_user_id, roomId, content)
    if (allowed.reason) return fail(403, allowed.reason)
    path = `${base}/send/${encodeURIComponent(event.type)}/${randomUUID()}`
    body = {
      ...content,
      'm.new_content': content,
      'm.relates_to': { rel_type: 'm.replace', event_id: eventId },
    }
  }
  const sent = await matrix(deps, ownerToken, path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!sent?.ok) return fail(sent?.status === 403 ? 403 : 502, 'mutation_failed')
  const result = await sent.json().catch(() => null)
  if (typeof result?.event_id !== 'string') return fail(502, 'invalid_response')
  return {
    status: 200,
    body: { roomId, eventId, action: parsed.data.action, changeEventId: result.event_id },
  }
}
