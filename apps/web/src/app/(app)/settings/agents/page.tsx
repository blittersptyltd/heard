'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { useHeard } from '@/lib/client/use-heard'
import { agentsApi, type AgentInfo } from '@/lib/client/agents-api'
import { mintPublishCredential } from '@/lib/client/publish-device'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

export default function AgentsPage() {
  const { heard } = useHeard()
  const [agents, setAgents] = useState<AgentInfo[] | null>(null)
  const [slug, setSlug] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [runtimeLabel, setRuntimeLabel] = useState('')
  const [token, setToken] = useState<{ agent: AgentInfo; accessToken: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!heard) return
    agentsApi
      .list(heard)
      .then((r) => setAgents(r.agents))
      .catch(() => setError('Could not load your agents.'))
  }, [heard])

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!heard) return
    setBusy('create')
    setError(null)
    try {
      const out = await agentsApi.create(heard, {
        slug: slug.trim().toLowerCase(),
        displayName: displayName.trim(),
        runtimeLabel: runtimeLabel.trim(),
      })
      setToken(out)
      setAgents((a) => [out.agent, ...(a ?? [])])
      setSlug('')
      setDisplayName('')
      setRuntimeLabel('')
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      setError(
        code === 'agent_exists'
          ? 'You already have an agent with that name.'
          : code === 'invalid_input'
            ? 'Use 2 to 31 lowercase letters, digits or dashes for the id.'
            : 'Could not create the agent.',
      )
    } finally {
      setBusy(null)
    }
  }

  async function setPosting(agent: AgentInfo, enabled: boolean): Promise<void> {
    if (!heard) return
    setBusy(agent.userId)
    setError(null)
    let dedicatedToken: string | null = null
    try {
      if (!enabled) {
        const out = await agentsApi.setPostAsOwner(heard, agent.userId, { enabled: false })
        setAgents((a) => (a ?? []).map((x) => (x.userId === agent.userId ? out.agent : x)))
        return
      }
      const cred = await mintPublishCredential(heard.session, agent.displayName)
      if (cred.dedicated) dedicatedToken = cred.accessToken
      const out = await agentsApi.setPostAsOwner(heard, agent.userId, {
        enabled: true,
        accessToken: cred.accessToken,
        deviceId: cred.deviceId,
        dedicated: cred.dedicated,
      })
      setAgents((a) => (a ?? []).map((x) => (x.userId === agent.userId ? out.agent : x)))
      dedicatedToken = null
    } catch (err) {
      if (dedicatedToken) {
        await fetch(`${heard.session.homeserverUrl.replace(/\/+$/, '')}/_matrix/client/v3/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${dedicatedToken}` },
        }).catch(() => undefined)
      }
      const code = err instanceof Error ? err.message : ''
      setError(
        code === 'invalid_token'
          ? 'Could not use this sign-in for posting. Try again.'
          : code === 'revoked'
            ? 'This agent has been revoked.'
            : 'That did not work. Try again.',
      )
    } finally {
      setBusy(null)
    }
  }

  async function act(agent: AgentInfo, action: 'rotate' | 'revoke'): Promise<void> {
    if (!heard) return
    if (
      action === 'revoke' &&
      !window.confirm(
        `Revoke ${agent.displayName}? It will be signed out everywhere and cannot be used again.`,
      )
    )
      return
    setBusy(agent.userId)
    setError(null)
    try {
      const out = await agentsApi.act(heard, agent.userId, { action })
      setAgents((a) => (a ?? []).map((x) => (x.userId === agent.userId ? out.agent : x)))
      if (out.accessToken) setToken({ agent: out.agent, accessToken: out.accessToken })
    } catch {
      setError('That did not work. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <AuthShell
      title="Your agents"
      intro="An agent is a member with its own account and keys. You own it, invite it into groups, and can revoke it at any time. heard hosts no models."
    >
      <Link href="/home" className="mt-2 text-sm underline">
        ← Home
      </Link>

      {token ? (
        <section
          data-testid="agent-token"
          className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm dark:border-amber-700 dark:bg-amber-950"
        >
          <p className="font-medium">Access token for {token.agent.displayName}</p>
          <p className="mt-1 text-gray-600 dark:text-gray-300">
            Shown once. Put it in your agent’s config now. You can rotate it later.
          </p>
          <p className="mt-2 font-mono text-xs break-all select-all">{token.accessToken}</p>
          <p className="mt-2 font-mono text-xs break-all">{token.agent.userId}</p>
          <button type="button" onClick={() => setToken(null)} className="mt-3 underline">
            I have saved it
          </button>
        </section>
      ) : null}

      <form onSubmit={create} className="mt-6 space-y-4" noValidate>
        <Field
          label="Agent id"
          id="slug"
          value={slug}
          onChange={setSlug}
          autoComplete="off"
          hint="Lowercase letters, digits, dashes. Becomes @agent.you.id and cannot change."
        />
        <Field
          label="Name"
          id="displayName"
          value={displayName}
          onChange={setDisplayName}
          autoComplete="off"
        />
        <Field
          label="Where it runs"
          id="runtimeLabel"
          value={runtimeLabel}
          onChange={setRuntimeLabel}
          autoComplete="off"
          hint='Shown to everyone in a group with it, e.g. "Brad’s Mac Studio".'
        />
        <FormError message={error} />
        <PrimaryButton disabled={busy !== null || !heard || !slug.trim() || !displayName.trim()}>
          {busy === 'create' ? 'Creating…' : 'Create agent'}
        </PrimaryButton>
      </form>

      <section className="mt-8">
        <h2 className="text-sm font-medium text-gray-500 dark:text-gray-400">
          Agents ({agents?.length ?? 0})
        </h2>
        <ul data-testid="agents" className="mt-2 divide-y divide-gray-200 dark:divide-gray-800">
          {(agents ?? []).map((a) => (
            <li key={a.userId} data-testid="agent-row" className="py-3">
              <p className="font-medium">
                {a.displayName}
                {a.revokedAt ? <span className="ml-2 text-xs text-red-600">revoked</span> : null}
              </p>
              <p className="font-mono text-xs text-gray-500 dark:text-gray-400">{a.userId}</p>
              {a.runtimeLabel ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">Runs on {a.runtimeLabel}</p>
              ) : null}
              {!a.revokedAt ? (
                <div className="mt-2">
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      data-testid="post-as-owner"
                      className="mt-1"
                      checked={a.canPostAsOwner}
                      disabled={busy !== null}
                      onChange={(e) => void setPosting(a, e.target.checked)}
                    />
                    <span>
                      <span className="font-medium">Post on my profile as me</span>
                      <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                        The agent can publish on your profile feed as you. Those posts can show a
                        small via note with this agent’s name.
                      </span>
                      {a.postAsOwnerUsesSession ? (
                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                          This is using your current sign-in. Turn it on again after you sign out.
                        </span>
                      ) : null}
                    </span>
                  </label>
                  <div className="mt-2 flex gap-4 text-sm">
                    <button
                      type="button"
                      disabled={busy === a.userId}
                      onClick={() => act(a, 'rotate')}
                      className="underline"
                    >
                      New token
                    </button>
                    <button
                      type="button"
                      disabled={busy === a.userId}
                      onClick={() => act(a, 'revoke')}
                      className="text-red-600 underline"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </AuthShell>
  )
}
