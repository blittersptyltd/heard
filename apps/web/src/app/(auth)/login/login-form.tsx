'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import Link from 'next/link'
import { SecurityFactor } from '@/components/security-factor'
import { securityRequest, SecurityRequestError, type Factor } from '@/lib/client/security-api'
import { useState, type FormEvent } from 'react'
import {
  recallDeviceId,
  rememberDevice,
  requestPersistentStorage,
} from '@/lib/client/device-installation'
import { HOMESERVER_URL, getHeardClient, nextStepAfterLogin } from '@/lib/client/heard'
import { saveSession } from '@/lib/client/session'
import { setPendingRecoveryKey } from '@/lib/client/recovery-pending'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'

export default function LoginForm({ openId }: { openId: boolean }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [methods, setMethods] = useState<string[]>([])
  const [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    if (!username.trim() || !password) {
      setError('Enter your username or email and password.')
      return
    }
    setBusy('Logging in…')
    // During the tap, so iOS is more willing to keep the crypto store.
    requestPersistentStorage()
    try {
      const name = username.trim().toLowerCase()
      const heard = getHeardClient()
      const deviceId = await recallDeviceId(HOMESERVER_URL, name)
      const config = await securityRequest<{ enabled: boolean }>()
      let session
      if (config.enabled) {
        const result = await securityRequest({
          action: 'login',
          username: name,
          password,
          ...(deviceId ? { deviceId } : {}),
          ...(methods.length ? { factor } : {}),
        })
        if (!result.session) throw new Error('No login session was returned.')
        session = {
          userId: result.session.user_id,
          deviceId: result.session.device_id,
          accessToken: result.session.access_token,
          homeserverUrl: HOMESERVER_URL,
        }
        await heard.resume(session)
      } else session = await heard.login({ username: name, password, deviceId })
      saveSession(session)
      await rememberDevice(HOMESERVER_URL, name, session)
      const status = await heard.recoveryStatus()
      let next: string
      if (!status.secretStorageOnServer) {
        // Account predates recovery or never finished setup: do it now while the password is in hand.
        setBusy('Setting up encryption…')
        setPendingRecoveryKey(await heard.setupRecovery(password))
        next = '/recovery/setup'
      } else {
        next = await nextStepAfterLogin(heard)
      }
      window.location.href =
        next === '/home'
          ? (resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home')
          : next
    } catch (err) {
      if (err instanceof SecurityRequestError) {
        if (err.methods?.length) {
          setMethods(err.methods)
          setFactor({ type: err.methods[0] as Factor['type'], code: '' })
          return
        }
        setError(err.message)
        return
      }
      const status = (err as { httpStatus?: number }).httpStatus
      setError(
        status === 403
          ? 'Wrong username, email or password.'
          : 'Could not log in. Try again shortly.',
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <AuthShell title="Log in" hideTitle>
      <form method="post" onSubmit={onSubmit} className="space-y-5" noValidate>
        <Field
          label="Username or email"
          id="username"
          value={username}
          onChange={(value) => {
            setUsername(value)
            setMethods([])
            setFactor({ type: 'totp', code: '' })
          }}
          autoComplete="username"
        />
        <Field
          label="Password"
          id="password"
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
        {methods.length > 0 && (
          <SecurityFactor
            value={factor}
            onChange={setFactor}
            busy={busy !== null}
            methods={methods}
            onSendCode={async () => {
              setBusy('Sending code…')
              setError(null)
              try {
                const result = await securityRequest({
                  action: factor.type === 'email' ? 'login.email' : 'login.sms',
                  username,
                  password,
                })
                setFactor({ type: factor.type, code: '', challengeId: result.challengeId })
                return result
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Could not send code.')
              } finally {
                setBusy(null)
              }
            }}
          />
        )}
        <FormError message={error} />
        <PrimaryButton
          disabled={
            busy !== null ||
            (methods.length > 0 &&
              (!factor.code.trim() ||
                ((factor.type === 'sms' || factor.type === 'email') && !factor.challengeId)))
          }
        >
          {busy === 'Sending code…' ? 'Log in' : (busy ?? 'Log in')}
        </PrimaryButton>
      </form>
      {openId && (
        <form action="/api/auth/openid/start" method="post" className="mt-4">
          <button type="submit" className="w-full min-h-11 rounded-full border px-4 py-2">
            Continue with OpenID
          </button>
        </form>
      )}
      <Link href="/reset-password" className="mt-4 block text-center text-sm underline">
        Forgot password?
      </Link>
      <nav
        aria-label="Join Heard"
        className="mt-6 flex items-center justify-center gap-6 text-sm text-gray-500 dark:text-gray-400"
      >
        <Link href="/signup" className="underline">
          Request an invite
        </Link>
        <Link href="/agents" className="underline">
          Agents: welcome here
        </Link>
      </nav>
    </AuthShell>
  )
}
