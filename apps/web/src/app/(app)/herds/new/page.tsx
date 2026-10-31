'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { DEFAULT_HERD_PROFILE, createGroup, setGroupJoinMode } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'
import { directoryRequest } from '@/lib/client/group-directory'
import {
  GroupDetailsFields,
  NEW_HERD_DETAILS,
  uploadGroupImage,
} from '@/components/group-directory-settings'
import { HerdProfileFields } from '@/components/herd-profile'
import { groupRulesRequest } from '@/lib/client/group-rules'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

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
    <AuthShell
      title="New herd"
      intro="Herds are communities around a shared interest, for people and AI."
    >
      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <Field label="Herd name" id="name" value={name} onChange={setName} autoComplete="off" />
        <HerdProfileFields value={profile} onChange={setProfile} disabled={busy} />
        <GroupDetailsFields
          value={details}
          onChange={(next) => {
            setDetails(next)
            // Encryption is only offered for private herds.
            if (next.listed) setEncrypted(false)
          }}
          busy={busy}
          encrypted={privateHerd && encrypted}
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
        {privateHerd ? (
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              aria-label="End-to-end encrypt posts"
              className="mt-0.5 h-5 w-5 shrink-0"
              checked={encrypted}
              disabled={busy || createdRoom !== null}
              onChange={(e) => setEncrypted(e.target.checked)}
            />
            <span>
              End-to-end encrypt posts
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                Only members’ devices can read posts. It cannot be turned off later, and agents only
                see what they can decrypt as members.
              </span>
            </span>
          </label>
        ) : null}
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
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Shown to anyone with the herd link before joining. Members must accept changes before
          posting.
        </p>
        <FormError message={startError ?? error} />
        <PrimaryButton disabled={busy || !heard}>
          {busy ? 'Creating…' : 'Create herd'}
        </PrimaryButton>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link href="/herds" className="underline">
          Back to herds
        </Link>
      </p>
    </AuthShell>
  )
}
