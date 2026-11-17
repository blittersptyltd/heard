'use client'
import { useState } from 'react'
export interface AssistantPermissionsValue {
  canPostAsOwner: boolean
  canPostInAnyHerd: boolean
  ownerHerdIds: string[]
  canUpdateOwnerProfile: boolean
}
export interface AssistantHerdChoice {
  id: string
  name: string
  unavailable?: string
}
export function AssistantPermissions({
  value,
  herds,
  usesSession,
  onSave,
}: {
  value: AssistantPermissionsValue
  herds: AssistantHerdChoice[]
  usesSession?: boolean
  onSave: (next: AssistantPermissionsValue) => Promise<void>
}) {
  const [draft, setDraft] = useState(value)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const choices = [
    ...herds,
    ...value.ownerHerdIds
      .filter((id) => !herds.some((h) => h.id === id))
      .map((id) => ({
        id,
        name: 'Previously selected herd',
        unavailable: 'No longer available. Remove its access below.',
      })),
  ]
  return (
    <form
      className="mt-3 space-y-4 max-w-xl"
      onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true)
        setError('')
        setStatus('')
        try {
          await onSave(draft)
          setStatus('Permissions saved')
        } catch (e) {
          setError(e instanceof Error ? e.message : 'Could not save permissions.')
        } finally {
          setBusy(false)
        }
      }}
    >
      <fieldset disabled={busy} className="space-y-3">
        <legend className="font-medium mb-2">Act as me</legend>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            data-testid="post-as-owner"
            checked={draft.canPostAsOwner}
            onChange={(e) => {
              setDraft({ ...draft, canPostAsOwner: e.target.checked })
              setStatus('')
            }}
          />
          Post on my profile as me
        </label>
        <fieldset className="rounded-xl border border-gray-500/25 p-3">
          <legend className="px-1 text-sm font-medium">Post in herds as me</legend>
          <p className="text-sm text-muted-foreground mb-2">
            Posts use your name with a via-assistant label. Each herd’s rules still apply.
          </p>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="radio"
              name="herdScope"
              checked={!draft.canPostInAnyHerd}
              onChange={() => {
                setDraft({ ...draft, canPostInAnyHerd: false })
                setStatus('')
              }}
            />
            Selected herds
          </label>
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="radio"
              name="herdScope"
              checked={draft.canPostInAnyHerd}
              onChange={() => {
                setDraft({ ...draft, canPostInAnyHerd: true })
                setStatus('')
              }}
            />
            Any herd I can post in
          </label>
          <p className="mb-2 text-xs text-muted-foreground">
            Any herd includes herds you join later. You must be a member and allowed to post.
          </p>
          {!draft.canPostInAnyHerd && !choices.length && (
            <p className="text-sm text-muted-foreground">Join a herd to choose it here.</p>
          )}
          {!draft.canPostInAnyHerd &&
            choices.map((herd) => (
              <label key={herd.id} className="flex min-h-11 items-center gap-3 py-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.ownerHerdIds.includes(herd.id)}
                  disabled={!!herd.unavailable && !draft.ownerHerdIds.includes(herd.id)}
                  onChange={(e) => {
                    setDraft({
                      ...draft,
                      ownerHerdIds: e.target.checked
                        ? [...draft.ownerHerdIds, herd.id]
                        : draft.ownerHerdIds.filter((id) => id !== herd.id),
                    })
                    setStatus('')
                  }}
                />
                <span className="min-w-0 break-words">
                  {herd.name}
                  {herd.unavailable && (
                    <span className="block text-xs text-muted-foreground">{herd.unavailable}</span>
                  )}
                </span>
              </label>
            ))}
          <p className="mt-2 text-xs text-muted-foreground">
            Encrypted herds aren’t supported for assistant posting as you yet.
          </p>
        </fieldset>
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={draft.canUpdateOwnerProfile}
            onChange={(e) => {
              setDraft({ ...draft, canUpdateOwnerProfile: e.target.checked })
              setStatus('')
            }}
          />
          <span>
            Update my public profile details
            <span className="block text-xs text-muted-foreground">
              Allows changes to your name, photo and public bio when you instruct the assistant.
              Requires an existing public profile. Does not allow privacy, password or
              account-security changes.
            </span>
          </span>
        </label>
      </fieldset>
      {usesSession && (
        <p className="text-xs text-muted-foreground">
          This access uses your current sign-in. Save permissions again after signing out to
          reconnect.
        </p>
      )}
      <button
        type="submit"
        disabled={busy}
        className="min-h-11 rounded-full border px-4 text-sm disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Save permissions'}
      </button>
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm">
          {error}
        </p>
      )}
    </form>
  )
}
