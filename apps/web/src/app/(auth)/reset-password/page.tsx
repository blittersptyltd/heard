'use client'
import Link from 'next/link'
import { Suspense, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'
import { SecurityFactor } from '@/components/security-factor'
import { securityRequest, type Factor } from '@/lib/client/security-api'
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<p>Loading password recovery…</p>}>
      <ResetPasswordForm />
    </Suspense>
  )
}
function ResetPasswordForm() {
  const params = useSearchParams()
  const continuation = params.get('challenge') ?? ''
  const initialChallenge = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    continuation,
  )
    ? continuation
    : null
  const [username, setUsername] = useState(''),
    [email, setEmail] = useState(''),
    [code, setCode] = useState(''),
    [password, setPassword] = useState(''),
    [confirm, setConfirm] = useState('')
  const [challengeId, setChallengeId] = useState<string | null>(initialChallenge),
    [emailProof, setEmailProof] = useState<{ challengeId: string; code: string } | null>(null)
  const [useMfa, setUseMfa] = useState(false),
    [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' })
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState(
      initialChallenge ? 'Enter the code sent to your email. It expires in 10 minutes.' : '',
    ),
    [done, setDone] = useState(false)
  return (
    <AuthShell
      title="Reset your password"
      intro={
        challengeId
          ? 'Enter your email code and choose a new password.'
          : 'Use the recovery email you previously verified in account security.'
      }
      leading={
        <Link href="/login" className="underline">
          ← Log in
        </Link>
      }
    >
      {done ? (
        <p className="mt-6" role="status">
          {message}
        </p>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={async (event) => {
            event.preventDefault()
            setError(null)
            setBusy(true)
            try {
              if (!challengeId) {
                const result = await securityRequest({ action: 'reset.start', username, email })
                setChallengeId(result.challengeId!)
                setMessage(result.message ?? '')
              } else {
                if (password !== confirm) throw new Error('The passwords do not match.')
                const result = await securityRequest({
                  action: 'reset.finish',
                  ...(emailProof ?? { challengeId, code }),
                  newPassword: password,
                  ...(useMfa ? { factor } : {}),
                })
                setMessage(result.message ?? 'Password changed.')
                setDone(true)
                setPassword('')
                setConfirm('')
              }
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Could not reset your password.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {!challengeId ? (
            <>
              <Field
                label="Username"
                id="username"
                value={username}
                onChange={setUsername}
                autoComplete="username"
              />
              <Field
                label="Recovery email"
                id="email"
                type="email"
                value={email}
                onChange={setEmail}
                autoComplete="email"
              />
            </>
          ) : (
            <>
              <p role="status" className="text-sm">
                {message}
              </p>
              {!emailProof && (
                <Field
                  label="Email code"
                  id="email-code"
                  value={code}
                  onChange={setCode}
                  autoComplete="one-time-code"
                />
              )}
              {emailProof && (
                <p className="text-sm">Email verified. Enter the SMS code to finish.</p>
              )}
              <Field
                label="New password"
                id="new-password"
                type="password"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                hint="At least 12 characters."
              />
              <Field
                label="Confirm new password"
                id="confirm-password"
                type="password"
                value={confirm}
                onChange={setConfirm}
                autoComplete="new-password"
              />
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={useMfa}
                  onChange={(e) => setUseMfa(e.target.checked)}
                />
                I have two-step verification enabled
              </label>
              {useMfa && (
                <SecurityFactor
                  value={factor}
                  onChange={setFactor}
                  busy={busy}
                  onSendSms={async () => {
                    setError(null)
                    setBusy(true)
                    try {
                      const result = await securityRequest({
                        action: 'reset.sms',
                        ...(emailProof ?? { challengeId, code }),
                      })
                      setEmailProof({ challengeId: result.challengeId!, code: result.code! })
                      setFactor({ type: 'sms', code: '', challengeId: result.smsChallengeId })
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Could not send code.')
                    } finally {
                      setBusy(false)
                    }
                  }}
                />
              )}
              <p className="text-sm text-gray-500">
                Your message recovery key is separate. Keep it to restore encrypted history on a new
                device.
              </p>
            </>
          )}
          <FormError message={error} />
          <PrimaryButton disabled={busy}>
            {busy ? 'Please wait…' : challengeId ? 'Change password' : 'Send email code'}
          </PrimaryButton>
          {challengeId && (
            <button
              type="button"
              className="underline text-sm"
              onClick={() => {
                setChallengeId(null)
                setEmailProof(null)
                setCode('')
                setFactor({ type: 'totp', code: '' })
              }}
            >
              Start again
            </button>
          )}
        </form>
      )}
    </AuthShell>
  )
}
