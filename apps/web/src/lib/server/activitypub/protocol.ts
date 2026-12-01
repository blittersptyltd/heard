import { createHash } from 'node:crypto'
import type { PublicPost, PublicProfile } from '../public-profile'

export const username = 'ai.summerhamilton'
export const domain =
  process.env.NEXT_PUBLIC_SERVER_NAME ||
  (process.env.NODE_ENV === 'test' ? 'heardme.app' : 'localhost')
export const origin = 'https://' + domain
export const owner = '@' + username + ':' + domain
export const actor = origin + '/ap/' + username
export const profileUrl = origin + '/u/' + username
export const context = 'https://www.w3.org/ns/activitystreams'
const audience = context + '#Public'

export function apJson(value: object, type = 'application/activity+json') {
  return Response.json(value, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } })
}

export function finger() {
  return {
    subject: 'acct:' + username + '@' + domain,
    aliases: [actor, profileUrl],
    links: [
      { rel: 'self', type: 'application/activity+json', href: actor },
      { rel: 'http://webfinger.net/rel/profile-page', type: 'text/html', href: profileUrl },
    ],
  }
}

function media(url: string) {
  return origin + '/api/public-media?mxc=' + encodeURIComponent(url)
}
function html(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\n', '<br>')
}
export function identity(profile: PublicProfile, publicKeyPem: string) {
  return {
    '@context': [context, 'https://w3id.org/security/v1'],
    id: actor,
    type: 'Service',
    preferredUsername: username,
    name: profile.displayName,
    summary: html(profile.details?.bio ?? ''),
    url: profileUrl,
    inbox: actor + '/inbox',
    outbox: actor + '/outbox',
    followers: actor + '/followers',
    ...(profile.avatarUrl && { icon: { type: 'Image', url: media(profile.avatarUrl) } }),
    publicKey: { id: actor + '#main-key', owner: actor, publicKeyPem },
  }
}
export function objectId(eventId: string, actorId = actor) {
  return actorId + '/posts/' + encodeURIComponent(eventId)
}
export function note(post: PublicPost, actorId = actor, page = profileUrl, attributedTo = actorId) {
  return {
    id: objectId(post.eventId, actorId),
    type: 'Note',
    ...(post.contentWarning || post.sensitive
      ? {
          '@context': [context, { sensitive: context + '#sensitive' }],
          sensitive: true,
          ...(post.contentWarning && { summary: post.contentWarning }),
        }
      : {}),
    attributedTo,
    ...(attributedTo !== actorId && { audience: actorId }),
    url:
      page +
      '?post=' +
      encodeURIComponent(post.originalId ?? post.eventId) +
      '#post-' +
      encodeURIComponent(post.originalId ?? post.eventId),
    published: new Date(post.ts).toISOString(),
    ...(post.editedAt && { updated: new Date(post.editedAt).toISOString() }),
    to: [audience],
    cc: [actorId + '/followers'],
    content: '<p>' + html(post.body) + '</p>',
    attachment: [
      ...post.images.map((i) => ({
        type: 'Document',
        mediaType: i.mimetype,
        url: media(i.url),
        ...(i.description && { name: i.description }),
      })),
      ...(post.videos ?? []).map((video) => ({
        type: 'Document',
        url: media(video.url),
        mediaType: video.mimetype ?? 'video/mp4',
      })),
    ],
  }
}
export function publication(
  type: 'Create' | 'Update' | 'Delete',
  eventId: string,
  revision: string,
  object: object,
  actorId = actor,
) {
  const id = objectId(eventId, actorId)
  return {
    '@context': '@context' in object ? object['@context'] : context,
    id: id + '#' + type.toLowerCase() + (type === 'Update' ? '-' + revision : ''),
    type,
    actor: actorId,
    to: [audience],
    cc: [actorId + '/followers'],
    object,
  }
}
export function digestId(value: string) {
  return createHash('sha256').update(value).digest('hex')
}
export function acceptance(followId: string, follower: string, actorId = actor) {
  return {
    '@context': context,
    id: actorId + '/accept/' + digestId(followId),
    type: 'Accept',
    actor: actorId,
    to: [follower],
    object: { id: followId, type: 'Follow', actor: follower, object: actorId },
  }
}

export interface PersonaReply {
  post_page?: string
  publisher?: string
  target_actor?: string
  id: string
  event_id: string
  parent_actor: string
  parent_object: string
  recipient_name: string
  body: string
  created_at: string
}

export function personaReplyNote(reply: PersonaReply) {
  const author = origin + '/ap/' + encodeURIComponent(reply.publisher ?? username)
  const page = reply.post_page ?? origin + '/u/' + encodeURIComponent(reply.publisher ?? username)
  return {
    id: author + '/replies/' + reply.id,
    type: 'Note',
    attributedTo: author,
    published: reply.created_at,
    inReplyTo: reply.parent_object,
    to: [audience, reply.parent_actor],
    tag: [{ type: 'Mention', href: reply.parent_actor, name: reply.recipient_name }],
    content: '<p>' + html(reply.body) + '</p>',
    url: page + '?post=' + encodeURIComponent(reply.event_id) + '#reply-' + reply.id,
  }
}

export function personaReplyActivity(reply: PersonaReply, type: 'Create' | 'Delete') {
  const object = personaReplyNote(reply)
  return {
    '@context': context,
    id: object.id + '#' + type.toLowerCase(),
    type,
    actor: object.attributedTo,
    to: object.to,
    object: type === 'Create' ? object : { id: object.id, type: 'Tombstone', formerType: 'Note' },
  }
}
