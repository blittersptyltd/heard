import { actorUrl, type ActorRoom } from './actors'
import { context, domain, objectId } from './protocol'

/** A Herd distributes a member's public Note to its own followers as a Group Announce. */
export function groupAnnounce(group: ActorRoom, event: string, published?: string) {
  const actor = actorUrl(group.username)
  const object = objectId(event, actor)
  return {
    '@context': context,
    id: object + '#announce',
    type: 'Announce',
    actor,
    object,
    ...(published && { published }),
    to: [context + '#Public'],
    cc: [actor + '/followers'],
  }
}

export function localMember(sender: string) {
  const suffix = ':' + domain
  if (!sender.startsWith('@') || !sender.endsWith(suffix)) return null
  const name = sender.slice(1, -suffix.length)
  return /^[a-z0-9][a-z0-9._-]{0,127}$/.test(name) && !/^herd\.[a-f0-9]{32}$/.test(name)
    ? name
    : null
}
