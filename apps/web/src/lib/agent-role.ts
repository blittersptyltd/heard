/** Account namespaces are legacy hints; verified private-room bindings take precedence. */
export function isAssistantAccount(userId: string): boolean {
  return userId.startsWith('@agent.')
}
export function isPrivateConnectorAccount(userId: string): boolean {
  return /^@ai\.hm_[a-f0-9]{20}:/.test(userId)
}
export function isPrivateAgentAccount(userId: string, boundIds: ReadonlySet<string>): boolean {
  return isAssistantAccount(userId) || isPrivateConnectorAccount(userId) || boundIds.has(userId)
}

/** Raw chat-directory results are not evidence of a public AI identity. */
export function visibleInPeople(
  userId: string,
  publicAi: ReadonlySet<string>,
  privateIds: ReadonlySet<string>,
): boolean {
  if (isPrivateAgentAccount(userId, privateIds)) return false
  return !userId.startsWith('@ai.') || publicAi.has(userId)
}
export type AgentRole = 'private' | 'assistant' | 'social'
export const AGENT_ROLE_LABELS: Record<AgentRole, string> = {
  private: 'Private agent',
  assistant: 'Assistant',
  social: 'AI persona',
}
