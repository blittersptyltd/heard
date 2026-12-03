'use client'
import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { AuthShell, FormError, PrimaryButton } from '@/components/auth-form'
import { SecurityFactor } from '@/components/security-factor'
import { HOMESERVER_URL, getHeardClient, nextStepAfterLogin } from '@/lib/client/heard'
import { requestPersistentStorage, rememberDevice } from '@/lib/client/device-installation'
import { saveSession } from '@/lib/client/session'
import type { Factor, SecurityResult } from '@/lib/client/security-api'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

async function request(
  action: 'status' | 'sms' | 'finish',
  factor?: Factor,
): Promise<SecurityResult> {
  const response = await fetch('/api/auth/openid/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ action, factor }),
  })
  const data = await response.json()
  if (!response.ok) throw new Error(data.error ?? 'Could not complete sign-in.')
  return data
}
export default function OpenIdLogin() {
  const [methods, setMethods] = useState<string[] | null>(null)
  const [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    request('status')
      .then(({ methods = [] }) => {
        if (active) {
          setMethods(methods)
          setFactor({ type: (methods[0] ?? 'totp') as Factor['type'], code: '' })
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [])

  async function finish(event: FormEvent) {
    event.preventDefault()
    if (busy || methods === null) return
    setBusy(true)
    setError(null)
    requestPersistentStorage()
    let issuedToken: string | undefined
    try {
      const { session: result } = await request('finish', methods.length ? factor : undefined)
      if (!result) throw new Error('Could not start this device.')
      issuedToken = result.access_token
      const heard = getHeardClient()
      const session = {
        userId: result.user_id,
        deviceId: result.device_id,
        accessToken: result.access_token,
        homeserverUrl: HOMESERVER_URL,
      }
      await heard.resume(session)
      if (!(await heard.recoveryStatus()).secretStorageOnServer) {
        throw new Error(
          'Sign in with your Heard password to set up encrypted recovery before using OpenID.',
        )
      }
      const next = await nextStepAfterLogin(heard)
      saveSession(session)
      issuedToken = undefined
      await rememberDevice(HOMESERVER_URL, result.user_id.split(':')[0]!.slice(1), session)
      window.location.href =
        next === '/home'
          ? (resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? next)
          : next
    } catch (e) {
      if (issuedToken) {
        // A delivered challenge cannot be retried. Revoke this specific device if
        // client startup or recovery checks failed before it could be saved.
        await fetch(new URL('/_matrix/client/v3/logout', HOMESERVER_URL), {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + issuedToken },
        }).catch(() => undefined)
      }
      setError(e instanceof Error ? e.message : 'Could not sign in.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthShell title="Finish signing in">
      <form method="post" onSubmit={finish} className="space-y-5">
        {methods === null && !error && <p role="status">Checking sign-in…</p>}
        {Boolean(methods?.length) && (
          <SecurityFactor
            value={factor}
            onChange={setFactor}
            methods={methods!}
            busy={busy}
            onSendCode={async () => {
              setBusy(true)
              setError(null)
              try {
                const result = await request('sms')
                setFactor({ type: 'sms', code: '', challengeId: result.challengeId })
                return result
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not send code.')
              } finally {
                setBusy(false)
              }
            }}
          />
        )}
        <FormError message={error} />
        {methods !== null && (
          <PrimaryButton disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</PrimaryButton>
        )}
      </form>
      <Link className="mt-4 inline-flex min-h-11 items-center underline" href="/login">
        Back to login
      </Link>
    </AuthShell>
  )
}
