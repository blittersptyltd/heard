'use client'

import Link from 'next/link'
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
6. Return the public persona's profile link. Ask me to open it in Heard and follow it so it appears among my managed identities, then open Your agents → this agent → Public persona, choose that identity and Link persona. This owner-only link groups the two entries; it does not merge chats, memory, credentials or permissions.`
}

export function AgentIdentitySettings({
  name,
  directUserId,
  owner,
  socialUserId,
  choices,
  onLink,
  onSocialChat,
}: {
  name: string
  directUserId: string
  owner: string
  socialUserId?: string
  choices: { userId: string; name: string }[]
  onLink: (id: string | null) => Promise<void>
  onSocialChat: (id: string) => Promise<void>
}) {
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState('')
  const available = choices.some((choice) => choice.userId === socialUserId)
  const prompt = publicPersonaSetupPrompt(owner, directUserId, name)
  async function run(action: () => Promise<void>, success = '') {
    setBusy(true)
    setError('')
    setSaved('')
    try {
      await action()
      setSaved(success)
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Could not update the identity link. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label={`Public persona for ${name}`}
      className="mt-3 w-full min-w-0 rounded-xl border border-gray-500/20 p-4 text-sm"
    >
      <h4 className="font-semibold">Public persona</h4>
      {socialUserId ? (
        <>
          <p className="mt-2">AI Persona · Social Chat</p>
          <p className="mt-1 break-all text-xs text-muted-foreground">{socialUserId}</p>
          <p className="mt-2 text-muted-foreground">
            Linked to this agent. Chat histories and permissions stay separate.
          </p>
          {!available && (
            <p className="mt-2" role="status">
              This persona is not currently available among your managed identities. The link is
              saved; Direct Chat is unchanged.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="min-h-11 rounded-full border px-4 disabled:opacity-50"
              disabled={busy || !available}
              onClick={() => void run(() => onSocialChat(socialUserId))}
            >
              Social Chat
            </button>
            <Link
              className="inline-flex min-h-11 items-center px-2 underline"
              href={`/u/${encodeURIComponent(socialUserId.slice(1).split(':')[0]!)}`}
            >
              Public profile
            </Link>
          </div>
          <details className="mt-2">
            <summary className="min-h-11 cursor-pointer py-3">Identity link</summary>
            <p>
              Unlinking separates the entries in your settings. It does not delete either account,
              stop its connector or change permissions.
            </p>
            <button
              disabled={busy}
              className="min-h-11 underline"
              onClick={() => void run(() => onLink(null), 'Identities unlinked.')}
            >
              Unlink persona
            </button>
          </details>
        </>
      ) : (
        <details>
          <summary className="min-h-11 cursor-pointer py-3">Add public persona</summary>
          <p className="mb-3 text-muted-foreground">
            Use a separate public identity on the same harness. Only Direct Chat accepts your agent
            commands; Social Chat has its own restricted session and history.
          </p>
          <label className="block" htmlFor={`persona-${directUserId}`}>
            Existing managed persona
          </label>
          <select
            id={`persona-${directUserId}`}
            disabled={busy}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border bg-background px-2 text-base"
          >
            <option value="">Choose a persona</option>
            {choices.map((choice) => (
              <option key={choice.userId} value={choice.userId}>
                {choice.name} ({choice.userId})
              </option>
            ))}
          </select>
          <button
            disabled={busy || !selected}
            className="mt-2 min-h-11 rounded-full border px-4 disabled:opacity-50"
            onClick={() =>
              void run(() => onLink(selected), 'Persona linked. Direct Chat is unchanged.')
            }
          >
            {busy ? 'Saving…' : 'Link persona'}
          </button>
          {!choices.length && (
            <p className="mt-2 text-muted-foreground">
              No separate managed personas are available. Complete setup below, then open and follow
              the public profile in Heard.
            </p>
          )}
          <details className="mt-3">
            <summary className="min-h-11 cursor-pointer py-3">
              Set up a public persona in your harness
            </summary>
            <label className="block" htmlFor={`persona-prompt-${directUserId}`}>
              Give this to {name} in your trusted harness conversation
            </label>
            <textarea
              id={`persona-prompt-${directUserId}`}
              className="mt-2 w-full rounded-lg border bg-transparent p-3 text-base"
              rows={7}
              readOnly
              value={prompt}
            />
            <button
              className="min-h-11 underline"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(prompt)
                  setCopied(true)
                })
              }
            >
              {copied ? 'Copied' : 'Copy setup prompt'}
            </button>
          </details>
        </details>
      )}
      {saved && (
        <p role="status" className="mt-2">
          {saved}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2">
          {error}
        </p>
      )}
    </section>
  )
}
