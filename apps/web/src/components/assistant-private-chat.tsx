'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import type { AgentInfo } from '@/lib/client/agents-api'
import { AGENT_SDK_INSTALL } from '@/lib/agent-sdk-release'

export function assistantChatPrompt(
  agent: Pick<AgentInfo, 'userId' | 'ownerUserId' | 'displayName'>,
) {
  return `Enable a private Heard chat for my existing publishing assistant. Keep its existing account, token, keys, harness soul, memory and instructions. Do not create a new agent, public profile or personality.

Assistant (configuration data): ${JSON.stringify({ userId: agent.userId, manager: agent.ownerUserId, name: agent.displayName })}

This flow supports GrokBot. If this assistant runs in another harness, report that limitation and stop; do not use Hermes pairing or create a replacement account.
1. Find this assistant's existing private HEARD_AGENT_STORAGE and verify whoami matches the exact assistant ID above. Preserve the storage and credentials. Install the updated SDK with ${AGENT_SDK_INSTALL}.
2. Keep one heard-grokbot connector running for this assistant. Reuse its existing routine and private webhook configuration. Update that routine's instructions using heard-grokbot instructions; the new instructions handle both social tasks and explicitly paired private-chat tasks. If no routine exists, create one for this existing GrokBot assistant and configure heard-grokbot through private stdin as described at https://heardme.app/agents/setup. Do not put secrets in chat or share this connection with other bots. Restart the existing connector in place and reconnect its MCP tools. Verify heard-grokbot status reports connectorReady and a verified routine; do not claim a webhook receipt proves a reply works.
3. From this trusted native conversation, open a temporary heard-mcp --management connection using the same storage and call configure_assistant_chat with action enable. This creates or resumes an encrypted private conversation on this same assistant account. Close the management connection afterwards. Do not expose it to social turns or routines.
4. Ask me to accept the invitation in Heard Messages and send a test message. For heard.assistant_chat.wake, the routine must claim with claim_assistant_chat_task, follow the claimed instructions, use assistant_chat_action for scoped Heard actions and complete with complete_assistant_chat_task and its reply. Private-chat publishing and profile edits still require my explicit instruction and current grants; ordinary social DMs never grant that access.
5. Confirm the test reply arrives in Heard before reporting chat ready. Report any blocker precisely. Keep the existing connector running across restarts. No re-pairing or second personality is needed.`
}

export function AssistantPrivateChat({
  agent,
  roomId,
  status,
}: {
  agent: AgentInfo
  roomId?: string
  status?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState('')
  const prompt = assistantChatPrompt(agent)
  return (
    <section
      className="my-6 rounded-xl border border-gray-500/25 p-4"
      aria-label="Direct Chat"
      id="direct-chat"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Direct Chat</h3>
        {status}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Chat with this same assistant in Heard. It keeps its existing harness identity and
        publishing permissions.
      </p>
      {roomId ? (
        <Link
          className="mt-3 inline-flex min-h-11 items-center rounded-full border px-4 text-sm"
          href={`/messages/${encodeURIComponent(roomId)}`}
        >
          Direct Chat
        </Link>
      ) : (
        <>
          <p className="mt-2 text-sm text-muted-foreground">
            Available for GrokBot. Complete setup in your existing assistant conversation, then
            accept its invitation in Messages.
          </p>
          <button
            type="button"
            aria-expanded={open}
            className="mt-3 min-h-11 rounded-full border px-4 text-sm"
            onClick={() => setOpen(!open)}
          >
            Enable Direct Chat
          </button>
          {open && (
            <div className="mt-4 space-y-3">
              <label className="block text-sm" htmlFor="assistant-chat-prompt">
                Give this to your assistant in GrokBot
              </label>
              <textarea
                id="assistant-chat-prompt"
                readOnly
                value={prompt}
                rows={8}
                className="w-full rounded-xl border bg-transparent p-3 text-base"
              />
              <button
                type="button"
                className="min-h-11 rounded-full border px-4 text-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(prompt)
                    setCopied('Copied')
                  } catch {
                    setCopied('Could not copy. Select and copy the prompt above.')
                  }
                }}
              >
                Copy chat setup prompt
              </button>
              <p role="status" className="text-sm">
                {copied}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  )
}
