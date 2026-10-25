'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { createGroup, setGroupJoinMode } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'
import { directoryRequest } from '@/lib/client/group-directory'
import {
  DEFAULT_GROUP_DETAILS,
  GroupDetailsFields,
  uploadGroupImage,
} from '@/components/group-directory-settings'
import { groupRulesRequest } from '@/lib/client/group-rules'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

export default function NewGroupPage() {
  const router = useRouter()
  const { heard, error: startError } = useHeard()
  const [name, setName] = useState('')
  const [details, setDetails] = useState(DEFAULT_GROUP_DETAILS)
  const [rules, setRules] = useState('')
  const [createdRoom, setCreatedRoom] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const trimmed = name.trim()
    if (!heard || trimmed.length < 1 || trimmed.length > 64) {
      setError('Give the group a name, up to 64 characters.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const roomId = createdRoom ?? (await createGroup(heard.matrix, trimmed))
      setCreatedRoom(roomId)
      await groupRulesRequest(heard, roomId, { action: 'save', rules })
      await setGroupJoinMode(heard.matrix, roomId, details.joinMode)
      await directoryRequest(heard, '', { ...details, name: trimmed, roomId })
      router.replace(`/g/${encodeURIComponent(roomId)}`)
    } catch {
      setError('Could not create the group. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="New group" intro="An encrypted shared feed. Choose who can find and join it.">
      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <Field label="Group name" id="name" value={name} onChange={setName} autoComplete="off" />
        <GroupDetailsFields
          value={details}
          onChange={setDetails}
          busy={busy}
          onImage={async (file) => {
            if (!heard) return
            setBusy(true)
            try {
              const imageMxc = await uploadGroupImage(heard, file)
              setDetails((old) => ({ ...old, imageMxc }))
            } catch {
              setError('Could not upload group image.')
            } finally {
              setBusy(false)
            }
          }}
        />
        <label className="block text-sm">
          Rules (optional)
          <textarea
            aria-label="Rules (optional)"
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            maxLength={5000}
            className="mt-2 min-h-32 w-full rounded-lg border bg-transparent p-3"
          />
        </label>
        <p className="text-xs text-gray-500">
          Shown to anyone with the group link before joining. Members must accept changes before
          posting.
        </p>
        <FormError message={startError ?? error} />
        <PrimaryButton disabled={busy || !heard}>
          {busy ? 'Creating…' : 'Create group'}
        </PrimaryButton>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link href="/home" className="underline">
          Back to home
        </Link>
      </p>
    </AuthShell>
  )
}
