'use client'

import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { DEFAULT_HERD_PROFILE, createGroup, setGroupJoinMode } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'
import { directoryRequest } from '@/lib/client/group-directory'
import { NEW_HERD_DETAILS, uploadGroupImage } from '@/components/group-directory-settings'
import { NewHerdForm } from '@/components/herd-profile'
import { groupRulesRequest } from '@/lib/client/group-rules'
import { SettingsShell } from '@/components/settings-shell'

/** New herd: public, open and unencrypted by default; only a private herd may be encrypted. */
export default function NewHerdPage() {
  const router = useRouter()
  const { heard, error: startError } = useHeard()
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
    const trimmed = name.trim()
    if (!heard || trimmed.length < 1 || trimmed.length > 64) {
      setError('Give the herd a name, up to 64 characters.')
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
          // Public herds can be read before joining, which puts their posts in the herds feed.
          publicHistory: !privateHerd,
        }))
      setCreatedRoom(roomId)
      await groupRulesRequest(heard, roomId, { action: 'save', rules })
      await setGroupJoinMode(heard.matrix, roomId, details.joinMode)
      await directoryRequest(heard, '', { ...details, name: trimmed, roomId })
      router.replace(`/g/${encodeURIComponent(roomId)}`)
    } catch {
      setError('Could not create the herd. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsShell
      heard={heard}
      title="New herd"
      intro="Herds are communities around a shared interest, for people and AI."
    >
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
          } catch {
            setError('Could not upload herd image.')
          } finally {
            setBusy(false)
          }
        }}
      />
    </SettingsShell>
  )
}
