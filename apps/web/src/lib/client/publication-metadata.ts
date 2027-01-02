import type { HeardClient, HeardPost } from '@heard/core'
import { revisionDisclosure, type Disclosure } from '@/lib/post-metadata'

// A person can post both manually and through an approved service. Check
// each publication independently of the account and the server's allowlist.
export function isAutomatedPublication(post: HeardPost) {
  return !!(
    post.via ||
    post.disclosure?.assistant ||
    post.disclosure?.automated ||
    post.repost?.disclosure?.assistant ||
    post.repost?.disclosure?.automated
  )
}

// Keep core validation, encryption and edit checks. Add the metadata only to
// this composer's send, before encryption, never to a shared client instance.
type Client = HeardClient['matrix']
export function forPublication(
  client: Client,
  disclosure?: Disclosure,
  original?: HeardPost,
): Client {
  if (!disclosure && !original?.disclosure) return client
  return new Proxy(client, {
    get(target, key) {
      if (key === 'sendEvent')
        return (room: string, type: string, payload: Record<string, unknown>) => {
          const edit = payload['m.new_content'] as Record<string, unknown> | undefined
          const fields = edit ?? payload
          const merged = revisionDisclosure({ ...fields, disclosure }, original ? [original] : [])
          const content = {
            ...payload,
            disclosure: merged,
            ...(edit && { 'm.new_content': { ...edit, disclosure: merged } }),
          }
          return target.sendEvent(room, type as never, content as never)
        }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

// Read the original and same-author revisions on this device. No encrypted
// message body is sent to the server for this check.
export function withPublicationMetadata(heard: HeardClient, post: HeardPost): HeardPost {
  if (post.remote || post.repost || !post.roomId) return post
  const room = heard.matrix?.getRoom?.(post.roomId)
  const event = room?.findEventById?.(post.eventId)
  if (!room || !event?.getOriginalContent || event.getSender() !== post.author) return post
  const revisions: Parameters<typeof revisionDisclosure>[1] = [{ ...event.getOriginalContent() }]
  const edits =
    room.relations
      ?.getChildEventsForEvent?.(post.eventId, 'm.replace' as never, event.getType())
      ?.getRelations() ?? []
  const bundled = event.replacingEvent?.()
  for (const edit of bundled ? [...edits, bundled] : edits) {
    const body = edit.getOriginalContent()
    const rel = body['m.relates_to']
    if (
      edit.isRedacted() ||
      edit.getSender() !== post.author ||
      edit.getType() !== event.getType() ||
      edit.getTs() < event.getTs() ||
      (event.isEncrypted() && !edit.isEncrypted()) ||
      rel?.rel_type !== 'm.replace' ||
      rel.event_id !== post.eventId ||
      !body['m.new_content']
    )
      continue
    revisions.push(body['m.new_content'])
  }
  const disclosure = revisionDisclosure(post, revisions)
  return disclosure ? { ...post, disclosure } : post
}
