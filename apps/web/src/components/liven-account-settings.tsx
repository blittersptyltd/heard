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
export function LivenCharacterPicker({
  account,
  agent,
  busy,
  act,
}: { account: Connected; agent?: string } & Control) {
  const [selected, choose] = useState('')
  const available = account.characters.filter(
    (c) => !account.links.some((l) => l.character_id === c.id),
  )
  return (
    <SettingsSection title="Liven profile and context" description={account.account}>
      {account.expired ? (
        <Link className="settings-button" href="/settings/integrations">
          Reconnect Liven in Integrations
        </Link>
      ) : !agent ? (
        <p>Bring this agent online to link a character.</p>
      ) : !available.length ? (
        <p>No unlinked characters are available from this Liven account.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">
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
            onClick={() => act({ action: 'pair', character: selected, agent })}
          >
            Link character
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
        account.expired ? 'Access expired. Disconnect and reconnect Liven.' : account.account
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
      <Link className="settings-button" href="/settings/agents">
        Manage agents
      </Link>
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
          Unlink character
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
      {account?.connected && links.length === 0 && (
        <LivenCharacterPicker
          account={account}
          agent={agents.find((id) => account.agents.includes(id))}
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
