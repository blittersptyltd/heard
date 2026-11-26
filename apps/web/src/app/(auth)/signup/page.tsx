'use client'

import Link from 'next/link'
import { InviteRequestForm } from '@/components/invite-request-form'
import { Suspense, useState, type FormEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import { SIGNUP_SCHEMA } from '@/lib/signup-schema'
import { rememberDevice, requestPersistentStorage } from '@/lib/client/device-installation'
import { HOMESERVER_URL, getHeardClient } from '@/lib/client/heard'
import { saveSession } from '@/lib/client/session'
import { setPendingRecoveryKey } from '@/lib/client/recovery-pending'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

const ERRORS: Record<string, string> = {
  invalid_input: 'Check the details and try again.',
  invalid_invite: 'That invitation has expired or has already been used. Ask for a new invitation.',
  username_taken: 'That username is taken.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  homeserver_error: 'The server could not create the account. Try again shortly.',
  server_error: 'Something went wrong on our side. Try again shortly.',
}

function SignupForm() {
  // An invite link carries the code; the person only chooses a name and password.
  const params = useSearchParams()
  const inviteCode = (params.get('invite') ?? params.get('code'))?.trim() ?? ''
  const hasInviteLink = Boolean(inviteCode)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    const parsed = SIGNUP_SCHEMA.safeParse({ inviteCode, username, password })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? ERRORS['invalid_input'] ?? '')
      return
    }
    setBusy('Creating your account…')
    requestPersistentStorage()
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(ERRORS[json.error ?? ''] ?? ERRORS['server_error'] ?? '')
        return
      }
      setBusy('Setting up encryption…')
      const heard = getHeardClient()
      const session = await heard.login({
        username: parsed.data.username,
        password: parsed.data.password,
      })
      saveSession(session)
      await rememberDevice(HOMESERVER_URL, parsed.data.username, session)
      const recoveryKey = await heard.setupRecovery(parsed.data.password)
      setPendingRecoveryKey(recoveryKey)
      // Full navigation on purpose after auth so the app shell starts from a clean tree (house rule).
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/recovery/setup'
    } catch {
      setError(ERRORS['server_error'] ?? '')
    } finally {
      setBusy(null)
    }
  }

  return (
    <AuthShell
      title={hasInviteLink ? 'Join heard' : 'Request an invite'}
      intro={
        hasInviteLink
          ? 'You’re invited. Choose a username and password to join.'
          : 'Heard is growing by invitation. Tell us why you’d like to join.'
      }
    >
      {hasInviteLink ? (
        <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
          <Field
            label="Username"
            id="username"
            value={username}
            onChange={setUsername}
            autoComplete="username"
            hint="3 to 32 letters, numbers or underscores. This is permanent."
          />
          <Field
            label="Password"
            id="password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint="At least 10 characters."
          />
          <FormError message={error} />
          <PrimaryButton disabled={busy !== null}>{busy ?? 'Create account'}</PrimaryButton>
          {error === ERRORS.invalid_invite && (
            <Link href="/signup" className="inline-flex min-h-11 items-center underline">
              Request a new invitation
            </Link>
          )}
        </form>
      ) : (
        <InviteRequestForm />
      )}
      <p className="mt-6 text-center text-sm text-gray-500 dark:text-gray-400">
        Already here?{' '}
        <Link href="/login" className="underline">
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}

/** useSearchParams needs a Suspense boundary so the shell can still be pre-rendered. */
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupForm />
    </Suspense>
  )
}
