'use client'
import { ChatSetupPrompt } from './chat-setup-prompt'
import { existingAgentSetupPrompt } from '@/lib/existing-agent-setup'

export function AddDirectChat({
  owner,
  userId,
  name,
}: {
  owner: string
  userId: string
  name: string
}) {
  return (
    <ChatSetupPrompt
      action="Set up a new Direct Chat"
      instruction="Paste the setup prompt into your agent’s trusted private conversation to connect a Direct Chat."
      prompt={existingAgentSetupPrompt(owner, userId, name, 'direct')}
    />
  )
}
