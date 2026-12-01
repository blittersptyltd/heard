import { RelationType, type MatrixClient, type Room } from 'matrix-js-sdk'
import {
  downloadAttachment,
  encryptAttachmentForRoom,
  uploadAttachment,
  type Attachment,
} from './attachments.js'
import { HEARD_POST_EVENT_TYPE } from './constants.js'
import { getProfileRoom, isProfileRoomOf } from './heard-rooms.js'
import { getPublicProfileRoom, isProfilePublic, isPublicProfileRoomOf } from './public-profile.js'
import { POST_AUDIENCE_POINTER, postOrigin, postWarnings } from './post-identity.js'
import { canDeletePost, editPost, toHeardPost, type HeardPost } from './posts.js'

export type PostAudience = 'connections' | 'everyone'

export function authorPostAudience(
  client: MatrixClient,
  post: Pick<HeardPost, 'author' | 'roomId' | 'remote' | 'repost' | 'legacyMessage'>,
): PostAudience | null {
  const owner = client.getUserId()
  const room = client.getRoom(post.roomId)
  if (
    !owner ||
    owner !== post.author ||
    !room ||
    post.remote ||
    post.repost ||
    post.legacyMessage ||
    room.getMyMembership() !== 'join'
  )
    return null
  if (isProfileRoomOf(room, owner) && room.hasEncryptionStateEvent()) return 'connections'
  return isPublicProfileRoomOf(room, owner) && !room.hasEncryptionStateEvent() ? 'everyone' : null
}

async function pointer(
  client: MatrixClient,
  room: Room,
  id: string,
): Promise<{ event_id?: string; withdrawn?: boolean }> {
  try {
    return await client.getStateEvent(room.roomId, POST_AUDIENCE_POINTER, id)
  } catch (error) {
    if ((error as { errcode?: string }).errcode === 'M_NOT_FOUND') return {}
    throw error
  }
}

async function readProfileEdition(
  client: MatrixClient,
  room: Room,
  eventId: string,
  logicalId: string,
  owner = client.getUserId(),
) {
  const wire = await client.fetchRoomEvent(room.roomId, eventId)
  if (
    wire.sender !== owner ||
    wire.unsigned?.redacted_because ||
    !Object.keys(wire.content ?? {}).length
  )
    throw Error('The post has been removed.')
  const event = client.getEventMapper()({ ...wire, room_id: room.roomId })
  await client.decryptEventIfNeeded(event)
  // The latest edit may be outside this device’s timeline window.
  const replacements = []
  let from: string | undefined
  do {
    const page = await client.relations(room.roomId, eventId, RelationType.Replace, undefined, {
      from,
      limit: 100,
    })
    for (const replacement of page.events) {
      if (replacement.getSender() !== owner || replacement.isRedacted()) continue
      await client.decryptEventIfNeeded(replacement)
      if (replacement.isDecryptionFailure())
        throw Error('Open this post on a device that can read its latest edit.')
      replacements.push(replacement)
    }
    from = page.nextBatch ?? undefined
  } while (from)
  const post = toHeardPost(room, event, replacements)
  if (!post || post.author !== owner || (post.originalId ?? post.eventId) !== logicalId)
    throw Error('The original post is unavailable. Refresh the feed and try again.')
  return post
}

/** Open an old permalink even when the Connections event has scrolled out of the local timeline. */
export async function linkedConnectionsPost(
  client: MatrixClient,
  roomId: string,
  owner: string,
  id: string,
) {
  const room = client.getRoom(roomId)
  if (
    !/^\$[^\s/]{1,254}$/.test(id) ||
    !room ||
    room.getMyMembership() !== 'join' ||
    !isProfileRoomOf(room, owner) ||
    !room.hasEncryptionStateEvent()
  )
    return null
  const anchor = await pointer(client, room, id)
  return readProfileEdition(client, room, anchor.event_id ?? id, id, owner)
}

/** Load older private relations using the viewer's membership and device keys. */
export async function loadConnectionsActivity(
  client: MatrixClient,
  room: Room,
  owner: string,
  eventId: string,
  includeReplies = true,
) {
  if (
    room.getMyMembership() !== 'join' ||
    !isProfileRoomOf(room, owner) ||
    !room.hasEncryptionStateEvent()
  )
    throw Error('Connections activity is unavailable.')
  const wire = await client.fetchRoomEvent(room.roomId, eventId)
  if (wire.sender !== owner || wire.type !== 'm.room.encrypted' || wire.unsigned?.redacted_because)
    throw Error('Connections activity is unavailable.')
  const parent = client.getEventMapper()({ ...wire, room_id: room.roomId })
  await client.decryptEventIfNeeded(parent)
  if (parent.getType() !== HEARD_POST_EVENT_TYPE)
    throw Error('This device could not open the original post.')
  const types = includeReplies
    ? [RelationType.Annotation, RelationType.Thread]
    : [RelationType.Annotation]
  for (const type of types) {
    let from: string | undefined
    do {
      const page = await client.relations(room.roomId, eventId, type, undefined, {
        from,
        limit: 100,
      })
      for (const event of page.events) {
        await client.decryptEventIfNeeded(event)
        if (event.isDecryptionFailure())
          throw Error('Some earlier replies could not be decrypted on this device.')
        if (event.getRelation()?.event_id === eventId)
          await room.relations.aggregateChildEvent(event, room.getUnfilteredTimelineSet(), parent)
      }
      from = page.nextBatch ?? undefined
    } while (from)
  }
}

async function audienceMedia(
  client: MatrixClient,
  room: Room,
  media: Attachment,
): Promise<Attachment> {
  if (room.hasEncryptionStateEvent()) return encryptAttachmentForRoom(client, room, media)
  // A public event must never carry the key or MXC of a private attachment.
  const clean = await uploadAttachment(client, room, {
    blob: await downloadAttachment(client, media),
    mimetype: media.info.mimetype,
    width: media.info.w,
    height: media.info.h,
    duration: media.info.duration,
  })
  if (media.description) clean.description = media.description
  if (media.thumbnail) clean.thumbnail = await audienceMedia(client, room, media.thumbnail)
  return clean
}

async function editionContent(client: MatrixClient, room: Room, post: HeardPost) {
  const media = (item: Attachment) => audienceMedia(client, room, item)
  return {
    version: 1,
    body: post.body,
    ...postWarnings(post),
    ...(post.quote && { quote: post.quote }),
    ...(post.allowQuotes && { allowQuotes: true }),
    'au.heard.origin': { id: post.originalId ?? post.eventId, ts: post.ts },
    images: await Promise.all(post.images.map(media)),
    videos: await Promise.all((post.videos ?? []).map(media)),
    ...(post.preview && {
      preview: { ...post.preview, image: post.preview.image && (await media(post.preview.image)) },
    }),
    ...(post.question && { question: true }),
    ...(post.mentions.length && { 'm.mentions': { user_ids: post.mentions } }),
  }
}

/** Remove the plaintext edits too: redacting a Matrix root does not redact replacements. */
async function withdrawPublicEvent(client: MatrixClient, room: Room, eventId: string) {
  const edits = new Set<string>()
  let from: string | undefined
  do {
    const page = await client.relations(
      room.roomId,
      eventId,
      RelationType.Replace,
      HEARD_POST_EVENT_TYPE,
      { from, limit: 100 },
    )
    for (const edit of page.events) {
      const id = edit.getId()
      if (id && edit.getSender() === client.getUserId() && !edit.isRedacted()) edits.add(id)
    }
    from = page.nextBatch ?? undefined
  } while (from)
  for (const id of edits) await client.redactEvent(room.roomId, id)
  await client.redactEvent(room.roomId, eventId)
}

export async function changePostAudience(
  client: MatrixClient,
  selection: Pick<HeardPost, 'roomId' | 'eventId' | 'originalId' | 'author' | 'ts'>,
  target: PostAudience,
  claim?: () => Promise<void>,
  allowQuotes?: boolean,
): Promise<string> {
  const current = authorPostAudience(client, selection)
  if (!current) throw Error('Only the author can change a profile post’s audience.')
  if (target === current) {
    if (current === 'everyone' && allowQuotes !== undefined) {
      const room = client.getRoom(selection.roomId)!
      const post = await readProfileEdition(
        client,
        room,
        selection.eventId,
        selection.originalId ?? selection.eventId,
      )
      if ((post.allowQuotes === true) !== allowQuotes)
        await editPost(
          client,
          post,
          post.body,
          post.images,
          post.preview,
          post.videos,
          post.mentions,
          allowQuotes,
        )
    }
    return selection.eventId
  }
  const privateRoom = getProfileRoom(client)
  const publicRoom = getPublicProfileRoom(client)
  if (!publicRoom || (target === 'everyone' && !isProfilePublic(client)))
    throw Error('Turn on Public profile in Settings before sharing with Everyone.')
  if (
    !privateRoom?.hasEncryptionStateEvent() ||
    publicRoom.hasEncryptionStateEvent() ||
    privateRoom.getMyMembership() !== 'join' ||
    publicRoom.getMyMembership() !== 'join' ||
    (current === 'connections' ? privateRoom : publicRoom).roomId !== selection.roomId
  )
    throw Error('The profile rooms are unavailable. Refresh the feed and try again.')
  const id = selection.originalId ?? selection.eventId
  if (!postOrigin({ id, ts: selection.ts })) throw Error('Wait for the post to finish sending.')
  const source = current === 'connections' ? privateRoom : publicRoom
  const published = await pointer(client, publicRoom, id)
  const record = (room: Room, eventId: string, withdrawn = false) =>
    client.sendStateEvent(
      room.roomId,
      POST_AUDIENCE_POINTER as never,
      { event_id: eventId, withdrawn } as never,
      id,
    )
  if (target === 'connections' && published.withdrawn && published.event_id === selection.eventId) {
    const publicEvent = await client.fetchRoomEvent(publicRoom.roomId, selection.eventId)
    const stored = await pointer(client, privateRoom, id)
    if (!stored.event_id) throw Error('Could not verify the Connections version. Try again.')
    await readProfileEdition(client, privateRoom, stored.event_id, id)
    await claim?.()
    // The checkpoint is written after the private edition is complete. Retrying must
    // not restore older text from a public root whose replacements were already redacted.
    if (!publicEvent.unsigned?.redacted_because && Object.keys(publicEvent.content ?? {}).length)
      await withdrawPublicEvent(client, publicRoom, selection.eventId)
    return stored.event_id
  }
  const post = await readProfileEdition(client, source, selection.eventId, id)
  if (target === 'everyone') {
    if (published.event_id && !published.withdrawn) {
      await readProfileEdition(client, publicRoom, published.event_id, id)
      await claim?.()
      return published.event_id
    }
    await claim?.()
    const content = await editionContent(client, publicRoom, {
      ...post,
      allowQuotes: allowQuotes ?? post.allowQuotes,
    })
    if (!isProfilePublic(client)) throw Error('Your public profile is switched off.')
    await record(privateRoom, post.eventId)
    const { event_id } = await client.sendEvent(
      publicRoom.roomId,
      HEARD_POST_EVENT_TYPE as never,
      content as never,
      'audience-public-' + id + '-' + (published.event_id ?? 'first'),
    )
    await record(publicRoom, event_id)
    return event_id
  }
  if (published.event_id && published.event_id !== post.eventId)
    throw Error('The audience changed on another device. Refresh the feed.')
  const existing = await pointer(client, privateRoom, id)
  const content = await editionContent(client, privateRoom, post)
  let destination = existing.event_id
  await claim?.()
  if (existing.event_id) {
    await readProfileEdition(client, privateRoom, existing.event_id, id)
    await client.sendEvent(
      privateRoom.roomId,
      HEARD_POST_EVENT_TYPE as never,
      {
        ...content,
        'm.new_content': content,
        'm.relates_to': { rel_type: RelationType.Replace, event_id: existing.event_id },
      } as never,
      'audience-private-edit-' + post.eventId,
    )
  } else {
    const { event_id } = await client.sendEvent(
      privateRoom.roomId,
      HEARD_POST_EVENT_TYPE as never,
      content as never,
      'audience-private-' + id,
    )
    destination = event_id
    await record(privateRoom, event_id)
  }
  // Keep the last public id so a later promotion gets a fresh transaction and event.
  await record(publicRoom, post.eventId, true)
  await withdrawPublicEvent(client, publicRoom, post.eventId)
  return destination!
}

/** Removing a logical post also removes its retained Connections root and current public edition. */
export async function deletePost(client: MatrixClient, post: HeardPost) {
  if (!canDeletePost(client, post)) throw Error('You cannot delete this post.')
  const audience = authorPostAudience(client, post)
  if (!audience) return void (await client.redactEvent(post.roomId, post.eventId))
  const id = post.originalId ?? post.eventId
  const pub = getPublicProfileRoom(client)
  const priv = getProfileRoom(client)
  const published = pub && (await pointer(client, pub, id))
  const anchor = priv && (await pointer(client, priv, id))
  if (!published?.event_id && !anchor?.event_id)
    return void (await client.redactEvent(post.roomId, post.eventId))
  if (priv && anchor?.event_id) {
    const wire = await client.fetchRoomEvent(priv.roomId, anchor.event_id)
    if (!wire.unsigned?.redacted_because && Object.keys(wire.content ?? {}).length) {
      await readProfileEdition(client, priv, anchor.event_id, id)
      await client.redactEvent(priv.roomId, anchor.event_id)
    }
  }
  if (pub && published?.event_id) {
    const wire = await client.fetchRoomEvent(pub.roomId, published.event_id)
    if (wire.unsigned?.redacted_because || !Object.keys(wire.content ?? {}).length) return
    await readProfileEdition(client, pub, published.event_id, id)
    await withdrawPublicEvent(client, pub, published.event_id)
  }
}
