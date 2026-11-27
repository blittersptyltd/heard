import {
  agentIdentityLinks,
  agentMarkOf,
  getProfileRoom,
  isPersonaUserId,
  localpart,
  managedSocialIdentities,
  privateAgentChats,
  type HeardClient,
} from '@heard/core'

/** These groups organise the manager's settings. Each operation still targets its original account. */
export function personaSettingsDirectory(
  heard: HeardClient,
  connectorSocialIds: readonly string[] = [],
) {
  const chats = privateAgentChats(heard.matrix)
  const socials = managedSocialIdentities(heard.matrix, connectorSocialIds)
  const links = agentIdentityLinks(heard.matrix)
  const privateFeed = getProfileRoom(heard.matrix)
  const direct = chats
    .filter(({ userId }) => isPersonaUserId(userId))
    .map(({ userId, room }) => {
      const mark = agentMarkOf(room, userId)
      const meta = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
      const membership = privateFeed?.getMember(userId)?.membership
      return {
        userId,
        roomId: room.roomId,
        name: room.getMember(userId)?.rawDisplayName || room.name || localpart(userId),
        computer: mark?.host || (typeof meta?.computer === 'string' ? meta.computer : ''),
        profile: typeof meta?.profile === 'string' ? meta.profile : '',
        feed: !privateFeed
          ? 'Unknown'
          : membership === 'join'
            ? 'Shared'
            : membership === 'invite'
              ? 'Invited'
              : 'Off',
      }
    })
  function find(userId: string): PersonaSettingsGroup | null {
    const link = links.find((link) => link.directUserId === userId || link.socialUserId === userId)
    const paired =
      link &&
      direct.some((chat) => chat.userId === link.directUserId) &&
      socials.some((social) => social.userId === link.socialUserId)
    const rooms = direct.filter((chat) => chat.userId === (paired ? link.directUserId : userId))
    const social = socials.find(
      (persona) => persona.userId === (paired ? link.socialUserId : userId),
    )
    if (!rooms.length && !social) return null
    return {
      id: rooms[0]?.userId ?? social!.userId,
      name: social?.name ?? rooms[0].name,
      rooms,
      social,
    }
  }
  function groupingCandidates(group: PersonaSettingsGroup) {
    const hasDirect = group.rooms.length > 0
    const candidates = hasDirect ? socials : direct
    const reserved = new Set(links.flatMap((link) => [link.directUserId, link.socialUserId]))
    if (reserved.has(group.id)) return []
    return [
      ...new Map(
        candidates.filter((item) => !reserved.has(item.userId)).map((item) => [item.userId, item]),
      ).values(),
    ]
  }
  return { chats, socials, links, find, groupingCandidates }
}

export interface PersonaSettingsGroup {
  id: string
  name: string
  rooms: {
    userId: string
    roomId: string
    name: string
    computer: string
    profile: string
    feed: string
  }[]
  social?: ReturnType<typeof managedSocialIdentities>[number]
}
