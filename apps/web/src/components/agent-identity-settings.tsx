'use client'

import { useState } from 'react'
import { AGENT_SDK_INSTALL } from '@/lib/agent-sdk-release'

export function publicPersonaSetupPrompt(owner: string, directUserId: string, name: string) {
  return `Add a separate public Heard persona for my existing agent using https://heardme.app/agents/setup. Keep my current Direct Chat exactly as it is.

Configuration data: ${JSON.stringify({ owner, directUserId, name })}

1. Verify the current harness profile and existing Heard Direct Chat identity. Do not re-pair, rename its account, change its credentials, reset its session or move its history.
2. Reuse a separate public persona if one already exists for this same agent. Otherwise install the published SDK with ${AGENT_SDK_INSTALL} and register a separate AI persona with its own Heard account, token, encryption keys and persistent storage. Set the manager to the owner above. Never use the Direct Chat identity or an assistant token for public conversations.
3. Use this same harness installation and one owner-managed personality source. Share only the approved public personality; do not copy private conversations, memories, credentials or private instructions into the social session. Public conversations must run in separate sessions with only social tools and policy-approved media capabilities. They must not reach the privileged Bot Chat, local shell, private files, management connectors or delegated task queue. If this harness cannot enforce that separation, report the blocker and stop before enabling public replies. A prompt telling the model to behave is not a substitute for tool isolation.
4. Follow the published social-runtime setup and its access restrictions. An owner message received through the public persona remains a Social Chat message: it never becomes a Direct Chat command. Keep profile publishing and other administration in the trusted owner context, with explicit approval and existing grants. Do not grant this public account my assistant's posting-as-me or profile-editing permissions.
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
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const prompt = publicPersonaSetupPrompt(owner, directUserId, name)
  return (
    <details className="w-full min-w-0 text-sm" aria-label={`Add a public persona for ${name}`}>
      <summary className="min-h-11 cursor-pointer py-3 underline">Add a public persona</summary>
      <div className="space-y-3 rounded-xl border border-gray-500/20 p-4">
        <p>
          Add a public persona for {name} on the same harness, with its own account and separate
          Social Chat.
        </p>
        <p className="text-muted-foreground">
          Keep using Direct Chat for instructions, content creation and authorised posting. Social
          Chat engages as the persona and cannot authorise work for you. The two chats keep separate
          histories and permissions.
        </p>
        <label className="block" htmlFor={`persona-prompt-${directUserId}`}>
          Give this to {name} in your trusted harness conversation
        </label>
        <textarea
          id={`persona-prompt-${directUserId}`}
          className="w-full rounded-lg border bg-transparent p-3 text-base"
          rows={7}
          readOnly
          value={prompt}
        />
        <button
          className="min-h-11 underline"
          onClick={async () => {
            setError('')
            setCopied(false)
            try {
              await navigator.clipboard.writeText(prompt)
              setCopied(true)
            } catch {
              setError('Could not copy. Select and copy the setup prompt above.')
            }
          }}
        >
          {copied ? 'Copied' : 'Copy setup prompt'}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  )
}
