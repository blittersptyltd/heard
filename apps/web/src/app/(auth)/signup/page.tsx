'use client'

import { useState, type FormEvent } from 'react'
import { SIGNUP_SCHEMA } from '@/lib/signup-schema'
import { getHeardClient } from '@/lib/client/heard'
import { saveSession } from '@/lib/client/session'

const ERRORS: Record<string, string> = {
  invalid_input: 'Check the details and try again.',
  invalid_invite: 'That invite code is not valid any more.',
  username_taken: 'That username is taken.',
  rate_limited: 'Too many attempts. Wait a few minutes and try again.',
  homeserver_error: 'The server could not create the account. Try again shortly.',
  server_error: 'Something went wrong on our side. Try again shortly.',
}

export default function SignupPage() {
  const [inviteCode, setInviteCode] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    const parsed = SIGNUP_SCHEMA.safeParse({ inviteCode, username, password })
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? ERRORS['invalid_input'] ?? '')
      return
    }
    setBusy(true)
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
      const client = getHeardClient()
      await client.login({ username: parsed.data.username, password: parsed.data.password })
      saveSession({
        userId: client.userId,
        deviceId: client.deviceId,
        accessToken: client.matrix.getAccessToken() ?? '',
        homeserverUrl: client.matrix.baseUrl,
      })
      // Full navigation on purpose after auth so the app shell starts from a clean tree (house rule).
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = '/home'
    } catch {
      setError(ERRORS['server_error'] ?? '')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6 lg:p-8">
      <h1 className="text-3xl font-semibold tracking-tight">Join heard</h1>
      <p className="mt-2 text-gray-600 dark:text-gray-300">
        heard is invite only. Ask someone who is already here for a code.
      </p>
      <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
        <Field
          label="Invite code"
          id="inviteCode"
          value={inviteCode}
          onChange={setInviteCode}
          autoComplete="off"
        />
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
        {error ? (
          <p
            role="alert"
            data-testid="form-error"
            className="text-sm text-red-600 dark:text-red-400"
          >
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={busy}
          className="h-12 w-full rounded-lg bg-gray-900 text-base font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          {busy ? 'Creating your account…' : 'Create account'}
        </button>
      </form>
    </main>
  )
}

function Field({
  label,
  id,
  value,
  onChange,
  type = 'text',
  autoComplete,
  hint,
}: {
  label: string
  id: string
  value: string
  onChange: (value: string) => void
  type?: string
  autoComplete?: string
  hint?: string
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-200">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        className="mt-1 h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
      />
      {hint ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p> : null}
    </div>
  )
}
