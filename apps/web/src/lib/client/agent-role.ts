import { resolvedIdentityLinks, type HarnessDirectory } from './use-harness-directory'
import { privateAgentChats, type HeardClient } from '@heard/core'
import { isAssistantAccount, isPrivateConnectorAccount, type AgentRole } from '@/lib/agent-role'

export function conversationAgentRole(
  heard: HeardClient | null,
  roomId: string | null,
  userId: string,
): { role: AgentRole; privateChat: boolean } | null {
  const chats = heard ? privateAgentChats(heard.matrix) : []
  const owned = chats.find((chat) => chat.userId === userId)
  const privateChat = chats.some((chat) => chat.userId === userId && chat.room.roomId === roomId)
  if (isAssistantAccount(userId)) return { role: 'assistant', privateChat }
  if (owned || isPrivateConnectorAccount(userId)) return { role: 'private', privateChat }
  return userId.startsWith('@ai.') ? { role: 'social', privateChat: false } : null
}

/** Only a verified management chat may borrow its explicitly paired public identity for display. */
export function pairedPhotoSource(
  heard: HeardClient | null,
  userId: string,
  privateChat?: boolean,
  reports?: HarnessDirectory,
) {
  return heard && privateChat
    ? resolvedIdentityLinks(heard, reports).find((link) => link.directUserId === userId)
        ?.socialUserId
    : undefined
}
