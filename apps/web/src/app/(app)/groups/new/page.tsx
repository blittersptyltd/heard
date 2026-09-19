'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { createGroup } from '@heard/core'
import { useHeard } from '@/lib/client/use-heard'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

export default function NewGroupPage() {
  const router = useRouter()
  const { heard, error: startError } = useHeard()
  const [name, setName] = useState('')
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
      const roomId = await createGroup(heard.matrix, trimmed)
      router.replace(`/g/${encodeURIComponent(roomId)}`)
    } catch {
      setError('Could not create the group. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthShell title="New group" intro="A private, encrypted space for the people you choose.">
      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <Field label="Group name" id="name" value={name} onChange={setName} autoComplete="off" />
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
