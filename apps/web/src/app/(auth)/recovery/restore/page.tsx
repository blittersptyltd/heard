'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { ensureStarted } from '@/lib/client/heard'
import { setPendingRecoveryKey } from '@/lib/client/recovery-pending'
import { AuthShell, Field, FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'

export default function RecoveryRestorePage() {
  const router = useRouter()
  const [recoveryKey, setRecoveryKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [startFresh, setStartFresh] = useState(false)
  const [password, setPassword] = useState('')

  async function onRestore(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    setBusy('Restoring your history…')
    try {
      const heard = await ensureStarted()
      if (!heard) {
        router.replace('/login')
        return
      }
      await heard.restoreFromRecoveryKey(recoveryKey)
      window.location.href =
        resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
    } catch (err) {
      console.error('restore failed', err)
      setError('That key did not unlock your account. Check it and try again.')
    } finally {
      setBusy(null)
    }
  }

  async function onStartFresh(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    setBusy('Setting up new encryption…')
    try {
      const heard = await ensureStarted()
      if (!heard) {
        router.replace('/login')
        return
      }
      setPendingRecoveryKey(await heard.setupRecovery(password))
      router.replace('/recovery/setup')
    } catch (err) {
      console.error('start fresh failed', err)
      setError('Could not reset. Check your password and try again.')
    } finally {
      setBusy(null)
    }
  }

  if (startFresh) {
    return (
      <AuthShell
        title="Start fresh"
        intro="This creates a new recovery key. Messages sent before today stay unreadable on this device, forever. Your account, herds and group chats are unchanged."
      >
        <form onSubmit={onStartFresh} className="mt-8 space-y-5" noValidate>
          <Field
            label="Password"
            id="password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            hint="Needed to confirm it is you."
          />
          <FormError message={error} />
          <PrimaryButton disabled={busy !== null || !password}>
            {busy ?? 'Create a new recovery key'}
          </PrimaryButton>
          <SecondaryButton onClick={() => setStartFresh(false)}>Back</SecondaryButton>
        </form>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title="Enter your recovery key"
      intro="This device is new. Your recovery key unlocks your message history here."
    >
      <form onSubmit={onRestore} className="mt-8 space-y-5" noValidate>
        <Field
          label="Recovery key"
          id="recoveryKey"
          value={recoveryKey}
          onChange={setRecoveryKey}
          autoComplete="off"
        />
        <FormError message={error} />
        <PrimaryButton disabled={busy !== null || recoveryKey.trim().length < 20}>
          {busy ?? 'Unlock'}
        </PrimaryButton>
        <SecondaryButton onClick={() => setStartFresh(true)}>
          I lost my recovery key
        </SecondaryButton>
      </form>
    </AuthShell>
  )
}
