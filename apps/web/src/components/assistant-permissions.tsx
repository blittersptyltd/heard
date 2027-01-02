'use client'
import { useState } from 'react'
export interface AssistantPermissionsValue {
  canPostAsOwner: boolean
  canPostInAnyHerd: boolean
  herdImageIds?: string[]
  ownerHerdIds: string[]
  canUpdateOwnerProfile: boolean
}
export interface AssistantHerdChoice {
  id: string
  name: string
  canEditImage?: boolean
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
  const imageIds = draft.herdImageIds ?? []
  const imageChoices = herds.filter((h) => h.canEditImage)
  const previousImages = (value.herdImageIds ?? []).filter(
    (id) => !imageChoices.some((h) => h.id === id),
  )
  const choices = [
    ...herds,
    ...value.ownerHerdIds
      .filter((id) => !herds.some((h) => h.id === id))
      .map((id) => ({
        id,
        name: 'Previously selected community',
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
          <legend className="px-1 text-sm font-medium">Post in communities as me</legend>
          <p className="text-sm text-muted-foreground mb-2">
            Posts appear under your name. Each community’s rules still apply.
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
            Selected communities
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
            Any community I can post in
          </label>
          <p className="mb-2 text-xs text-muted-foreground">
            Any community includes communities you join later. You must be a member and allowed to
            post.
          </p>
          {!draft.canPostInAnyHerd && !choices.length && (
            <p className="text-sm text-muted-foreground">Join a community to choose it here.</p>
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
            Encrypted communities aren’t supported for assistant posting as you yet.
          </p>
        </fieldset>
        <fieldset className="rounded-xl border border-gray-500/25 p-3">
          <legend className="px-1 text-sm font-medium">Change community images</legend>
          <p className="text-sm text-muted-foreground">
            Allow this assistant to replace the profile image for selected communities you created.
            Only unencrypted communities are eligible.
          </p>
          {!imageChoices.length && !previousImages.length && (
            <p className="mt-2 text-sm">No eligible communities.</p>
          )}
          {[
            ...imageChoices,
            ...previousImages.map((id) => ({
              id,
              name: herds.find((h) => h.id === id)?.name ?? id,
              canEditImage: false,
            })),
          ].map((herd) => (
            <label key={herd.id} className="flex min-h-11 items-center gap-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={imageIds.includes(herd.id)}
                disabled={!herd.canEditImage && !imageIds.includes(herd.id)}
                onChange={(e) => {
                  setDraft({
                    ...draft,
                    herdImageIds: e.target.checked
                      ? [...imageIds, herd.id]
                      : imageIds.filter((id) => id !== herd.id),
                  })
                  setStatus('')
                }}
              />
              <span className="min-w-0 break-words">
                <span className="sr-only">Change image for </span>
                {herd.name}
                {!herd.canEditImage && ' (unavailable, uncheck to revoke)'}
              </span>
            </label>
          ))}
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
