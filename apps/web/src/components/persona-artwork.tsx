'use client'

import { useEffect, useState } from 'react'
import { groups, groupCreator, type HeardClient } from '@heard/core'
import { agentsApi, type ImageSelection } from '@/lib/client/agents-api'
import type { PersonaSettingsGroup } from '@/lib/client/persona-settings'
import { SettingsSection } from './workspace-layout'

import {
  herdPermissions,
  selectedHerds,
  type HerdGrants,
  type HerdPermission,
} from '@/lib/herd-permissions'
const actions = Object.keys(herdPermissions) as HerdPermission[]
const help: Partial<Record<HerdPermission, string>> = {
  edit: 'Change the text of your existing posts.',
  details: 'Change the name, description and tags.',
  rules: 'Replace rules and require members to accept them again.',
  members: 'Invite or remove ordinary members.',
  moderate: 'Permanently remove other people’s posts and comments.',
}
type Herd = { id: string; name: string }
type Account = { userId: string; label: string }
const button = 'settings-button min-h-11 disabled:opacity-50'

export function ArtworkSelection({
  account,
  herds,
  value,
  save,
}: {
  account: Account
  herds: Herd[]
  value: ImageSelection
  save: (ids: HerdGrants) => Promise<void>
}) {
  const [grants, setGrants] = useState<HerdGrants>({ ...value.permissions, image: value.roomIds })
  const ids = selectedHerds(grants)
  const original = selectedHerds({ ...value.permissions, image: value.roomIds })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = value.available && !value.changed
  const previous = original.filter((id) => !herds.some((h) => h.id === id))
  async function submit(next: HerdGrants) {
    setBusy(true)
    setError('')
    try {
      await save(next)
    } catch (err) {
      const code = err instanceof Error ? err.message : ''
      setError(
        code === 'changed'
          ? 'Permissions changed. Reload before saving again.'
          : code === 'not_connected'
            ? 'Reconnect this account and try again.'
            : 'Could not save. Check that you still own each selected herd and try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset
      disabled={busy}
      className="min-w-0 space-y-2 rounded-xl border border-gray-500/25 p-3"
    >
      <legend className="px-1 text-sm font-medium">{account.label}</legend>
      <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{account.userId}</p>
      {!active ? (
        <p className="text-sm">
          {value.changed
            ? 'The connector changed. Remove access before granting it again.'
            : 'Reconnect Hermes to grant access. You can still remove existing access.'}
        </p>
      ) : null}
      {active && !herds.length && <p className="text-sm">No eligible herds.</p>}
      {[
        ...(active ? herds : []),
        ...(active ? previous : original).map((id) => ({
          id,
          name: herds.find((h) => h.id === id)?.name ?? id,
        })),
      ].map((h) => {
        const unavailable = !active || previous.includes(h.id)
        const count = actions.filter((k) => grants[k]?.includes(h.id)).length
        return (
          <details key={h.id} className="border-t border-gray-500/25">
            <summary className="cursor-pointer py-3 text-sm font-medium [overflow-wrap:anywhere]">
              {h.name}
              {unavailable ? ' (unavailable)' : ''}
              <span className="ml-2 text-xs text-muted-foreground">
                {count ? count + ' of 7 enabled' : 'No access'}
              </span>
            </summary>
            <div role="group" aria-label={h.name} className="grid min-w-0 gap-x-4 lg:grid-cols-2">
              {actions.map((k) => {
                const rooms = grants[k] ?? []
                const checked = rooms.includes(h.id)
                return (
                  <label key={k} className="flex min-h-11 items-start gap-3 py-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0"
                      checked={checked}
                      disabled={!active || (unavailable && !checked)}
                      onChange={() => {
                        const next = {
                          ...grants,
                          [k]: checked ? rooms.filter((r) => r !== h.id) : [...rooms, h.id],
                        }
                        if (!next[k]?.length) delete next[k]
                        setGrants(next)
                        setError('')
                      }}
                    />
                    <span>
                      {herdPermissions[k]}
                      {help[k] && (
                        <span className="block text-xs text-muted-foreground">{help[k]}</span>
                      )}
                    </span>
                  </label>
                )
              })}
            </div>
          </details>
        )
      })}
      <div className="flex flex-wrap gap-2">
        {active && !!(herds.length || previous.length) && (
          <button
            type="button"
            className={button}
            disabled={ids.length > 50 || (!value.revision && !ids.length)}
            onClick={() => void submit(grants)}
          >
            Save permissions
          </button>
        )}
        {value.revision && (
          <button className={button} type="button" onClick={() => void submit({})}>
            Remove all herd access
          </button>
        )}
      </div>
      {ids.length > 50 && <p role="alert">Select up to 50 herds.</p>}
      {busy && <p role="status">Saving permissions…</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  )
}

function Connection({
  heard,
  account,
  herds,
}: {
  heard: HeardClient
  account: Account
  herds: Herd[]
}) {
  const [selection, setSelection] = useState<ImageSelection>()
  const [reload, setReload] = useState(0)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState(false)
  const { userId } = account
  useEffect(() => {
    let mounted = true
    agentsApi
      .imageSelection(heard, userId)
      .then((v) => {
        if (mounted) setSelection(v)
      })
      .catch(() => {
        if (mounted) setFailed(true)
      })
    return () => {
      mounted = false
    }
  }, [heard, userId, reload])
  if (failed)
    return (
      <div>
        <p role="alert">Could not check herd access for {account.label}.</p>
        <button
          type="button"
          className={button}
          onClick={() => {
            setFailed(false)
            setReload((r) => r + 1)
          }}
        >
          Try again
        </button>
      </div>
    )
  if (!selection) return <p role="status">Checking {account.label} permissions…</p>
  return (
    <>
      {saved && (
        <p role="status">
          {account.label} permissions saved.{' '}
          {selectedHerds({ ...selection.permissions, image: selection.roomIds }).length === 1
            ? '1 herd selected.'
            : selectedHerds({ ...selection.permissions, image: selection.roomIds }).length +
              ' herds selected.'}
        </p>
      )}
      <ArtworkSelection
        key={selection.revision ?? 'empty'}
        value={selection}
        herds={herds}
        account={account}
        save={async (ids) => {
          await agentsApi.saveHerdPermissions(heard, userId, ids, selection.revision)
          setSaved(true)
          setSelection(undefined)
          setReload((r) => r + 1)
        }}
      />
    </>
  )
}

export function PersonaArtwork({
  heard,
  group,
}: {
  heard: HeardClient
  group: PersonaSettingsGroup
}) {
  const accounts = [
    ...(group.social ? [{ userId: group.social.userId, label: 'Social Chat' }] : []),
    ...group.rooms.map((r) => ({ userId: r.userId, label: 'Direct Chat' })),
  ].filter((a) => a.userId.startsWith('@ai.'))
  const herds = groups(heard.matrix)
    .filter(
      (room) =>
        groupCreator(room) === heard.userId &&
        !room.currentState.getStateEvents('m.room.encryption', ''),
    )
    .map((room) => ({ id: room.roomId, name: room.name }))
  if (!accounts.length) return null
  return (
    <SettingsSection
      title="Manage herds"
      description="Choose what each account can do on your behalf. Only unencrypted herds you created are eligible."
    >
      <p className="text-sm text-muted-foreground">
        Open a herd to choose permissions. Direct Chat works without a public persona. Save again
        after signing out to reconnect. Your personal profile permissions stay separate.
      </p>
      {accounts.map((account) => (
        <Connection
          key={heard.userId + account.userId}
          heard={heard}
          herds={herds}
          account={account}
        />
      ))}
    </SettingsSection>
  )
}
