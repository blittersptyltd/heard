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
    [busy, setBusy] = useState(false)
  const sequence = useRef(0)
  const reload = useCallback(async () => {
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
    setBusy(true)
    setError('')
    try {
      const result = await livenAccount<{ redirect?: string; state?: string }>({
        ...body,
        ...(account?.connected ? { id: account.id } : {}),
      })
      if (result.redirect && result.state) {
        sessionStorage.setItem(pendingLiven, result.state)
        location.assign(result.redirect)
      } else await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update Liven.')
    } finally {
      setBusy(false)
    }
  }
  return { account, error, busy, act, reload }
}
type Connected = Extract<LivenAccount, { connected: true }>
type Control = { busy: boolean; act: (v: Record<string, unknown>) => void }
function PairCharacter({
  character,
  agents,
  busy,
  act,
}: { character: { id: string; name: string }; agents: string[] } & Control) {
  const [selected, choose] = useState('')
  return (
    <div className="flex flex-wrap items-end gap-2 py-2">
      <label className="min-w-0 flex-1">
        {character.name}
        <select
          className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3 text-base"
          value={selected}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">Choose a Heard agent</option>
          {agents.map((a) => (
            <option key={a} value={a}>
              {a}
            </option>
          ))}
        </select>
      </label>
      <button
        className="settings-button"
        disabled={busy || !agents.includes(selected)}
        onClick={() => act({ action: 'pair', character: character.id, agent: selected })}
      >
        Pair agent
      </button>
    </div>
  )
}
export function LivenAccountCard({ account, busy, act }: { account: LivenAccount } & Control) {
  if (!account.connected)
    return (
      <SettingsSection
        title="Liven"
        description="Connect your characters to their Heard agents."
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
  const { characters, links } = account
  const available = account.agents.filter((id) => !links.some((l) => l.agent_id === id))
  return (
    <SettingsSection
      title="Liven"
      description={
        account.expired
          ? 'Access expired. Disconnect and connect again to choose your characters.'
          : `${account.account} · ${links.length} paired ${links.length === 1 ? 'agent' : 'agents'}`
      }
      action={
        <button
          className="settings-button"
          disabled={busy}
          onClick={() => act({ action: 'disconnect' })}
        >
          Disconnect Liven
        </button>
      }
    >
      {characters.map((c) => {
        const link = links.find((l) => l.character_id === c.id)
        return link ? (
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{c.name}</span>
            <Link
              className="settings-button"
              href={'/settings/agents/' + encodeURIComponent(link.agent_id)}
            >
              Agent settings
            </Link>
          </div>
        ) : (
          <PairCharacter key={c.id} character={c} agents={available} busy={busy} act={act} />
        )
      })}
      {characters.some((c) => !links.some((l) => l.character_id === c.id)) && !available.length && (
        <p>Bring the corresponding Heard agent online to pair it.</p>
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
        !error && <p role="status">Loading integrations…</p>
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
  busy,
  act,
}: { account: Connected; link: AgentLink } & Control) {
  const character = account.characters.find((c) => c.id === link.character_id)
  const target = { character: link.character_id, agent: link.agent_id }
  const update = (mode: string, syncProfile: boolean) =>
    act({ ...target, action: 'settings', mode, syncProfile })
  return (
    <SettingsSection
      title="Liven profile and context"
      description={character?.name ?? 'Character access was removed.'}
      action={
        <button
          className="settings-button"
          disabled={busy}
          onClick={() => act({ ...target, action: 'unpair' })}
        >
          Disconnect agent
        </button>
      }
    >
      {character && (
        <div className="grid gap-3">
          <label>
            Context delivery
            <select
              className="mt-1 block min-h-11 max-w-full rounded-lg border bg-background px-3 text-base"
              value={link.mode}
              disabled={busy}
              onChange={(e) => update(e.target.value, link.sync_profile)}
            >
              <option value="compact">Compact local card</option>
              <option value="on-demand">On demand</option>
            </select>
          </label>
          <p className="text-sm">
            {link.mode === 'compact'
              ? 'Keeps a short character card with this agent.'
              : 'Fetches character details when the agent requests them.'}
          </p>
          {!link.agent_id.startsWith('@ai.hm_') && (
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                disabled={busy}
                checked={link.sync_profile}
                onChange={(e) => update(link.mode, e.target.checked)}
              />
              Sync approved public name, bio and photo
            </label>
          )}
          <p className="text-sm">
            {link.last_read
              ? 'Last retrieved ' + new Date(link.last_read).toLocaleString()
              : 'Waiting for the agent’s first context request.'}
          </p>
        </div>
      )}
    </SettingsSection>
  )
}
export function LivenAgentSettings({ agents }: { agents: string[] }) {
  const { account, error, busy, act, reload } = useAccount()
  const links = account?.connected ? account.links.filter((l) => agents.includes(l.agent_id)) : []
  return (
    <>
      {account?.connected &&
        links.map((link) => (
          <LivenAgentPanel
            key={link.agent_id}
            account={account}
            link={link}
            busy={busy}
            act={act}
          />
        ))}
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
