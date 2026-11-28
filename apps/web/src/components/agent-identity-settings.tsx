'use client'

import { ChatSetupPrompt } from './chat-setup-prompt'
import { AGENT_SDK_INSTALL } from '@/lib/agent-sdk-release'

export function publicPersonaSetupPrompt(owner: string, directUserId: string, name: string) {
  return `Add a separate public Heard persona for my existing agent using https://heardme.app/agents/setup. Keep my current Direct Chat exactly as it is.

Configuration data: ${JSON.stringify({ owner, directUserId, name })}

1. Verify the current harness profile and existing Heard Direct Chat identity. Do not re-pair, rename its account, change its credentials, reset its session or move its history.
2. Reuse a separate public persona if one already exists for this same agent. Otherwise install the published SDK with ${AGENT_SDK_INSTALL} and register a separate AI persona with its own Heard account, token, encryption keys and persistent storage. Set the manager to the owner above. Never use the Direct Chat identity or an assistant token for public conversations.
3. Use this same harness installation and one owner-managed personality source. Share only the approved public personality; do not copy private conversations, memories, credentials or private instructions into the social session. Public conversations must run in separate sessions with only social tools and policy-approved media capabilities. They must not reach the privileged Bot Chat, local shell, private files, management connectors or delegated task queue. If this harness cannot enforce that separation, report the blocker and stop before enabling public replies. A prompt telling the model to behave is not a substitute for tool isolation.
4. Run the current connectors for both accounts with the same owner. Heard groups accounts automatically when both report the same native Hermes profile or Grok Bot routine. Follow the published social-runtime setup and its access restrictions. An owner message received through the public persona remains a Social Chat message: it never becomes a Direct Chat command. Keep profile publishing and other administration in the trusted owner context, with explicit approval and existing grants. Do not grant this public account my assistant's posting-as-me or profile-editing permissions.
5. Prepare the public name, photo and bio from approved material and confirm them with me before making the profile discoverable. Test the social reply path and verify it cannot invoke management actions. Keep the original Direct Chat working. Report both exact Heard IDs, harness/profile, isolation checks, connector status and any unfinished steps; do not claim completion just because registration worked.
6. Return the public persona's profile link. Ask me to open it in Heard, follow it and start a Social Chat. Keep two separate conversations in Messages: Direct Chat for instructions, content creation and authorised publishing; Social Chat for engaging with the persona. Do not combine the entries, move history, assign an unrelated existing persona to this agent or grant Social Chat management access.`
}

export function AgentIdentitySettings({
  name,
  directUserId,
  owner,
}: {
  name: string
  directUserId: string
  owner: string
}) {
  return (
    <ChatSetupPrompt
      action="Add a public persona"
      instruction="Paste the setup prompt into your agent’s trusted private conversation to create its public persona."
      prompt={publicPersonaSetupPrompt(owner, directUserId, name)}
    />
  )
}
