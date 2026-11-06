import type { MatrixClient, Room } from 'matrix-js-sdk'

export const MANAGEMENT_CHANNEL = 'au.heard.management.channel'

/** The conversation's bound agent chooses the channel; both rooms must have the same pair. */
export function managementChannel(
  client: MatrixClient,
  conversation: Room,
  owner: string,
): Room | null {
  const meta = conversation.currentState.getStateEvents('au.heard.management', '')?.getContent()
  if (meta?.version !== 1 || meta.owner !== owner || !conversation.hasEncryptionStateEvent())
    return null
  const pair = conversation
    .getMembers()
    .filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    pair.length !== 2 ||
    pair.some((m) => m.membership !== 'join') ||
    !pair.some((m) => m.userId === owner)
  )
    return null
  const bot = pair.find((m) => m.userId !== owner)!.userId
  const link = conversation.currentState.getStateEvents(MANAGEMENT_CHANNEL, '')
  if (link?.getSender() !== bot || link.getContent()?.version !== 1) return null
  const id = link.getContent()?.roomId
  if (typeof id !== 'string' || id === conversation.roomId) return null
  const channel = client.getRoom(id)
  if (!channel || !channel.hasEncryptionStateEvent()) return null
  const binding = channel.currentState.getStateEvents(MANAGEMENT_CHANNEL, '')
  const state = (type: string) => channel.currentState.getStateEvents(type, '')?.getContent()
  if (
    binding?.getSender() !== bot ||
    binding.getContent()?.conversationId !== conversation.roomId ||
    binding.getContent()?.owner !== owner ||
    binding.getContent()?.version !== 1 ||
    state('m.room.join_rules')?.join_rule !== 'invite' ||
    !['invited', 'joined'].includes(state('m.room.history_visibility')?.history_visibility)
  )
    return null
  const members = channel
    .getMembers()
    .filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
  if (
    members.length !== 2 ||
    members.some((m) => ![owner, bot].includes(m.userId) || m.membership !== 'join') ||
    !members.some((m) => m.userId === bot && m.membership === 'join')
  )
    return null
  return channel
}

const joining = new WeakMap<MatrixClient, Set<string>>()
export async function joinManagementChannels(client: MatrixClient, owner: string) {
  let pending = joining.get(client)
  if (!pending) {
    pending = new Set()
    joining.set(client, pending)
  }
  for (const room of client.getRooms()) {
    const meta = room.currentState.getStateEvents('au.heard.management', '')?.getContent()
    const pair = room.getMembers().filter((m) => ['join', 'invite'].includes(m.membership ?? ''))
    if (
      meta?.version !== 1 ||
      meta.owner !== owner ||
      !room.hasEncryptionStateEvent() ||
      pair.length !== 2 ||
      pair.some((m) => m.membership !== 'join') ||
      !pair.some((m) => m.userId === owner)
    )
      continue
    const bot = pair.find((m) => m.userId !== owner)!.userId
    const link = room.currentState.getStateEvents(MANAGEMENT_CHANNEL, '')
    const id = link?.getContent()?.roomId
    if (
      link?.getSender() !== bot ||
      link.getContent()?.version !== 1 ||
      typeof id !== 'string' ||
      id === room.roomId ||
      pending.has(id)
    )
      continue
    const channel = client.getRoom(id)
    // Invite state is stripped: trust only a link from the bound agent plus its invitation.
    // Full channel encryption/membership/reverse-link validation happens before reading controls.
    const invite = channel?.currentState.getStateEvents('m.room.member', owner)
    if (channel?.getMyMembership() !== 'invite' || invite?.getSender() !== bot) continue
    pending.add(id)
    try {
      await client.joinRoom(id)
    } catch {
      /* A later sync can retry. */
    } finally {
      pending.delete(id)
    }
  }
}
