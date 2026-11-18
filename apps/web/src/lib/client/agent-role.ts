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
