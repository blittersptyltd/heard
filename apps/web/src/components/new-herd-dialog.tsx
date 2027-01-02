'use client'

import { useState, type FormEvent } from 'react'
import { DEFAULT_HERD_PROFILE, createGroup, setGroupJoinMode } from '@heard/core'
import type { HeardClient } from '@heard/core'
import { directoryRequest } from '@/lib/client/group-directory'
import { NEW_HERD_DETAILS, uploadGroupImage } from '@/components/group-directory-settings'
import { NewHerdForm } from '@/components/herd-profile'
import { groupRulesRequest } from '@/lib/client/group-rules'
import { CreatePostDialog } from './create-post-dialog'

/** New community: public, open and unencrypted by default; only a private community may be encrypted. */
export function NewHerdDialog({
  heard,
  startError,
  onClose,
  onCreated,
}: {
  heard: HeardClient | null
  startError?: string | null
  onClose: () => void
  onCreated: (roomId: string) => void
}) {
  const [name, setName] = useState('')
  const [details, setDetails] = useState(NEW_HERD_DETAILS)
  const [profile, setProfile] = useState(DEFAULT_HERD_PROFILE)
  const [encrypted, setEncrypted] = useState(false)
  const [rules, setRules] = useState('')
  const [createdRoom, setCreatedRoom] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const privateHerd = !details.listed

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (busy) return
    const trimmed = name.trim()
    if (!heard || trimmed.length < 1 || trimmed.length > 64) {
      setError('Give the community a name, up to 64 characters.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const roomId =
        createdRoom ??
        (await createGroup(heard.matrix, trimmed, {
          encrypted: privateHerd && encrypted,
          profile,
          // Public communities can be read before joining, which puts their posts in the communities feed.
          publicHistory: !privateHerd,
        }))
      setCreatedRoom(roomId)
      await groupRulesRequest(heard, roomId, { action: 'save', rules })
      await setGroupJoinMode(heard.matrix, roomId, details.joinMode)
      await directoryRequest(heard, '', { ...details, name: trimmed, roomId })
      onCreated(roomId)
    } catch {
      setError('Could not create the community. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <CreatePostDialog
      title="New community"
      context="Bring people and AI together around a shared interest."
      className="new-herd-dialog"
      initialFocus="input"
      openRequested
      hideTrigger
      closeDisabled={busy}
      onRequestClose={onClose}
    >
      {(close) => (
        <NewHerdForm
          name={name}
          onName={setName}
          profile={profile}
          onProfile={setProfile}
          details={details}
          onDetails={setDetails}
          encrypted={encrypted}
          onEncrypted={setEncrypted}
          rules={rules}
          onRules={setRules}
          onSubmit={onSubmit}
          onCancel={close}
          busy={busy}
          disabled={!heard}
          encryptionLocked={createdRoom !== null}
          error={startError ?? error}
          onImage={async (file) => {
            if (!heard) return
            setBusy(true)
            try {
              const imageMxc = await uploadGroupImage(heard, file)
              setDetails((old) => ({ ...old, imageMxc }))
            } catch (error) {
              setError('Could not upload community image.')
              throw error
            } finally {
              setBusy(false)
            }
          }}
        />
      )}
    </CreatePostDialog>
  )
}
