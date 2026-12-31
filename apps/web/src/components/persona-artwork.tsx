'use client'

import { useEffect, useState } from 'react'
import { groups, groupCreator, type HeardClient } from '@heard/core'
import { agentsApi, type ImageSelection } from '@/lib/client/agents-api'
import type { PersonaSettingsGroup } from '@/lib/client/persona-settings'
import { SettingsSection } from './workspace-layout'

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
  save: (ids: string[]) => Promise<void>
}) {
  const [ids, setIds] = useState(value.roomIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = value.available && !value.changed
  const previous = value.roomIds.filter((id) => !herds.some((h) => h.id === id))
  async function submit(next: string[]) {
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
        ...(active ? previous : value.roomIds).map((id) => ({
          id,
          name: herds.find((h) => h.id === id)?.name ?? id,
        })),
      ].map((h) => {
        const unavailable = !active || previous.includes(h.id)
        return (
          <label key={h.id} className="flex min-h-11 items-center gap-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={ids.includes(h.id)}
              disabled={!active || (unavailable && !ids.includes(h.id))}
              onChange={(e) => {
                setIds(e.target.checked ? [...ids, h.id] : ids.filter((id) => id !== h.id))
                setError('')
              }}
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {h.name}
              {unavailable ? ' (unavailable)' : ''}
            </span>
          </label>
        )
      })}
      <div className="flex flex-wrap gap-2">
        {active && !!(herds.length || previous.length) && (
          <button
            type="button"
            className={button}
            disabled={ids.length > 50 || (!value.revision && !ids.length)}
            onClick={() => void submit(ids)}
          >
            Save permissions
          </button>
        )}
        {value.revision && (
          <button className={button} type="button" onClick={() => void submit([])}>
            Remove all image access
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
        <p role="alert">Could not check image access for {account.label}.</p>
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
          {selection.roomIds.length === 1
            ? '1 herd selected.'
            : selection.roomIds.length + ' herds selected.'}
        </p>
      )}
      <ArtworkSelection
        key={selection.revision ?? 'empty'}
        value={selection}
        herds={herds}
        account={account}
        save={async (ids) => {
          await agentsApi.saveImages(heard, userId, ids, selection.revision)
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
      title="Change herd images"
      description="Choose which unencrypted herds this Hermes account can update. Only herds you created are eligible. Each account needs its own permission."
    >
      <p className="text-sm text-muted-foreground">
        This uses your current sign-in. Save again after signing out to reconnect. Posting and
        profile permissions stay unchanged.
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
