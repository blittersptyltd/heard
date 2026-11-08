import type { MatrixClient, Room } from 'matrix-js-sdk'

/** Only private two-party management conversations belonging to this account, not control channels. */
export function privateAgentChats(client: MatrixClient): { room: Room; userId: string }[] {
  const owner = client.getUserId()
  if (!owner) return []
  return client.getRooms().flatMap((room) => {
    const state = (type: string) => room.currentState.getStateEvents(type, '')
    const management = state('au.heard.management')
    const meta = management?.getContent()
    if (
      meta?.version !== 1 ||
      meta.owner !== owner ||
      room.getMyMembership() !== 'join' ||
      !room.hasEncryptionStateEvent() ||
      state('m.room.join_rules')?.getContent()?.join_rule !== 'invite' ||
      state('au.heard.management.channel')?.getContent()?.conversationId
    )
      return []
    const members = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
    if (members.length !== 2 || !members.some((m) => m.userId === owner)) return []
    const partner = members.find((m) => m.userId !== owner)!
    if (partner.membership !== 'join' || management?.getSender() !== partner.userId) return []
    return [{ room, userId: partner.userId }]
  })
}

export function privateAgentIds(client: MatrixClient): Set<string> {
  return new Set(privateAgentChats(client).map(({ userId }) => userId))
}
