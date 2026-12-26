'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SettingsSection } from './workspace-layout'
import { PersonalProfileSuggestion } from './liven-integration'
import {
  livenAccount,
  pendingLiven,
  type LivenAccount,
  type AgentLink,
} from '@/lib/client/liven-account'

function useAccount() {
  const [account, setAccount] = useState<LivenAccount>(),
    [error, setError] = useState(''),
    [pending, setPending] = useState('')
  const sequence = useRef(0)
  const reload = useCallback(async () => {
    setError('')
    const seq = ++sequence.current
    try {
      const next = await livenAccount<LivenAccount>()
      if (seq === sequence.current) {
        setAccount(next)
        setError('')
      }
    } catch (e) {
      if (seq === sequence.current)
        setError(e instanceof Error ? e.message : 'Could not load Liven.')
    }
  }, [])
  useEffect(() => {
    void reload()
    return () => {
      sequence.current++
    }
  }, [reload])
  async function act(body: Record<string, unknown>) {
    setPending(String(body.action))
    setError('')
    try {
      const result = await livenAccount<{
        redirect?: string
        state?: string
        id?: string
        links?: AgentLink[]
      }>({
        ...body,
        ...(account?.connected ? { id: account.id } : {}),
      })
      if (result.redirect && result.state) {
        sessionStorage.setItem(pendingLiven, result.state)
        location.assign(result.redirect)
      } else if (result.links && account?.connected && result.id === account.id) {
        const { id, links } = result
        sequence.current++
        setAccount((previous) =>
          previous?.connected && previous.id === id ? { ...previous, links } : previous,
        )
      } else await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update Liven.')
    } finally {
      setPending('')
    }
  }
  return { account, error, busy: !!pending, pending, act, reload }
}
type Connected = Extract<LivenAccount, { connected: true }>
type Control = { busy: boolean; act: (v: Record<string, unknown>) => void }
export function LivenLoadingCard({ title = 'Liven profile and context' }: { title?: string }) {
  return (
    <SettingsSection title={title}>
      <div role="status">
        <span className="sr-only">Loading {title}…</span>
        <div aria-hidden="true" className="grid max-w-lg gap-3">
          <span className="skeleton-block h-3 w-36 rounded-full" />
          <span className="skeleton-block h-11 rounded-xl" />
        </div>
      </div>
    </SettingsSection>
  )
}
export function LivenCharacterPicker({
  account,
  agent,
  companion,
  busy,
  act,
}: { account: Connected; agent?: string; companion?: string } & Control) {
  const [selected, choose] = useState('')
  const available = account.characters.filter(
    (c) => !account.links.some((l) => l.character_id === c.id),
  )
  return (
    <SettingsSection
      title="Liven profile and context"
      description={companion ? 'Link a character to Direct and Social Chat.' : account.account}
    >
      {account.expired ? (
        <Link className="settings-button" href="/settings/integrations">
          Reconnect Liven in Integrations
        </Link>
      ) : !agent ? (
        <p>Bring the agent’s chats online to link a character.</p>
      ) : !available.length ? (
        <p>No unlinked characters are available from this Liven account.</p>
      ) : (
        <div className="flex max-w-2xl flex-wrap items-end gap-3">
          <label className="min-w-0 grow basis-52">
            Liven character
            <select
              className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
              value={selected}
              disabled={busy}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">Choose a character</option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button
            className="settings-button"
            disabled={busy || !available.some((c) => c.id === selected)}
            onClick={() => act({ action: 'pair', character: selected, agent, companion })}
          >
            {busy && <span className="spinner me-2 inline-block align-middle" aria-hidden="true" />}
            <span aria-live="polite">{busy ? 'Linking…' : 'Link character'}</span>
          </button>
        </div>
      )}
    </SettingsSection>
  )
}
export function LivenAccountCard({ account, busy, act }: { account: LivenAccount } & Control) {
  if (!account.connected)
    return (
      <SettingsSection
        title="Liven"
        description="Connect your Liven account to Heard."
        action={
          <button
            className="settings-button"
            disabled={busy}
            onClick={() => act({ action: 'connect' })}
          >
            Connect Liven
          </button>
        }
      >
        {null}
      </SettingsSection>
    )
  return (
    <SettingsSection
      title="Liven"
      description={
        account.expired
          ? 'Access expired. Reconnect to keep your linked characters and their settings.'
          : `Connected as ${account.account}`
      }
      action={
        <div className="flex flex-wrap items-center gap-2">
          {(account.expired || !account.production) && (
            <button
              className="settings-button"
              disabled={busy}
              onClick={() => act({ action: 'upgrade' })}
            >
              {account.expired ? 'Reconnect Liven' : 'Approve production access'}
            </button>
          )}
          <Link className="settings-button" href="/agents">
            Manage agents
          </Link>
          <button
            className="settings-button"
            disabled={busy}
            onClick={() => act({ action: 'disconnect' })}
          >
            Disconnect Liven
          </button>
        </div>
      }
    >
      {account.access === 'characters' && !account.expired && (
        <p className="mt-2 text-sm">
          This connection covers previously selected characters. To access your full Liven account,
          disconnect and reconnect.
        </p>
      )}
    </SettingsSection>
  )
}
export function LivenIntegration() {
  const { account, error, busy, act, reload } = useAccount()
  return (
    <>
      {account ? (
        <LivenAccountCard account={account} busy={busy} act={act} />
      ) : (
        !error && <LivenLoadingCard title="Liven" />
      )}
      {error && (
        <div>
          <p role="alert">{error}</p>
          <button className="settings-button" onClick={reload}>
            Retry
          </button>
        </div>
      )}
      <PersonalProfileSuggestion />
    </>
  )
}
export function LivenAgentPanel({
  account,
  link,
  pending,
  companion,
  social,
  busy,
  act,
}: {
  account: Connected
  link: AgentLink
  pending?: string
  companion?: string
  social?: string
} & Control) {
  const character = account.characters.find((c) => c.id === link.character_id)
  const target = { character: link.character_id, agent: link.agent_id }
  const shared = link.chats?.some((chat) => chat.chat !== 'original')
  const hasSocial =
    link.agent_id === social ||
    link.chats?.some((chat) => chat.chat === 'social' || chat.chat === 'direct')
  const update = (mode: string, syncProfile: boolean) =>
    act({ ...target, action: 'settings', mode, syncProfile })
  return (
    <SettingsSection
      title="Liven profile and context"
      description={character ? `Linked to ${character.name}` : 'Character access was removed.'}
      action={
        <button
          className="settings-button"
          disabled={busy}
          onClick={() => act({ ...target, action: 'unpair' })}
        >
          {pending === 'unpair' ? 'Unlinking…' : 'Unlink character'}
        </button>
      }
    >
      {character && (
        <div className="divide-y divide-[var(--workspace-border,#8883)] border-t border-[var(--workspace-border,#8883)]">
          {shared ? (
            <p className="py-3 text-sm">
              Direct and Social Chat use this character’s context. Direct messages stay private.
            </p>
          ) : (
            companion && (
              <button
                className="settings-button my-3"
                disabled={busy}
                onClick={() => act({ ...target, action: 'share', companion })}
              >
                {pending === 'share' ? 'Linking…' : 'Use context in both chats'}
              </button>
            )
          )}
          <label className="grid items-center gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,17rem)]">
            <span>
              <span className="block font-medium">Context delivery</span>
              <span
                id={`context-hint-${link.agent_id}`}
                className="settings-description block text-sm"
              >
                {link.mode === 'compact'
                  ? 'Keeps a short character card with this agent.'
                  : 'Fetches character details when the agent requests them.'}
              </span>
            </span>
            <select
              aria-label="Context delivery"
              aria-describedby={`context-hint-${link.agent_id}`}
              className="block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
              value={link.mode}
              disabled={busy}
              onChange={(e) => update(e.target.value, link.sync_profile)}
            >
              <option value="compact">Compact local card</option>
              <option value="on-demand">On demand</option>
            </select>
          </label>
          {account.production && (shared || link.agent_id !== social) && (
            <label className="flex min-h-14 items-center justify-between gap-4 py-3">
              <span>Allow shoot production in Direct Chat</span>
              <input
                type="checkbox"
                disabled={busy}
                checked={!!link.production_allowed}
                onChange={(e) =>
                  act({ ...target, action: 'production', allowed: e.target.checked })
                }
              />
            </label>
          )}
          {hasSocial && (
            <label className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-3">
              <span>Sync name, bio and photo to the Social profile</span>
              <input
                type="checkbox"
                disabled={busy}
                checked={link.sync_profile}
                onChange={(e) => update(link.mode, e.target.checked)}
              />
            </label>
          )}
          <p className="pt-3 text-sm text-muted-foreground" role="status">
            {pending === 'settings'
              ? 'Saving settings…'
              : link.last_read
                ? 'Last retrieved ' + new Date(link.last_read).toLocaleString()
                : 'Waiting for the agent’s first context request.'}
          </p>
        </div>
      )}
    </SettingsSection>
  )
}
export function LivenAgentSettings({ agents, social }: { agents: string[]; social?: string }) {
  const { account, error, busy, pending, act, reload } = useAccount()
  const links = account?.connected
    ? account.links.filter(
        (l) => agents.includes(l.agent_id) || l.chats?.some((c) => agents.includes(c.agent_id)),
      )
    : []
  const direct = [...new Set(agents.filter((id) => id !== social))]
  const pair = social && direct.length === 1 ? [social, direct[0]!] : []
  const bothOnline =
    account?.connected && pair.length === 2 && pair.every((id) => account.agents.includes(id))
  return (
    <>
      {!account && !error && <LivenLoadingCard />}
      {account?.connected &&
        links.map((link) => (
          <LivenAgentPanel
            key={link.agent_id}
            account={account}
            link={link}
            social={social}
            companion={
              links.length === 1 && bothOnline ? pair.find((id) => id !== link.agent_id) : undefined
            }
            pending={pending}
            busy={busy}
            act={act}
          />
        ))}
      {account?.connected && links.length === 0 && (
        <LivenCharacterPicker
          account={account}
          agent={
            pair.length
              ? bothOnline
                ? social
                : undefined
              : agents.find((id) => account.agents.includes(id))
          }
          companion={bothOnline ? direct[0] : undefined}
          busy={busy}
          act={act}
        />
      )}
      {error && (
        <div role="alert">
          {error}{' '}
          <button className="settings-button" onClick={reload}>
            Retry
          </button>
        </div>
      )}
    </>
  )
}
