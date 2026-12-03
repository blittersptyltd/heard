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
  const [methods, setMethods] = useState<string[]>([]),
    [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' })
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState(
      initialChallenge ? 'Enter the code sent to your email. It expires in 10 minutes.' : '',
    ),
    [done, setDone] = useState(false)
  return (
    <AuthShell
      title={done ? 'Password successfully reset' : 'Reset your password'}
      intro={
        done
          ? undefined
          : challengeId
            ? emailProof
              ? 'Choose a new password to finish recovering your account.'
              : 'Verify the code sent to your recovery email.'
            : 'Use the recovery email you previously verified in account security.'
      }
    >
      {done ? (
        <div className="mt-6 space-y-6">
          <p role="status">You can now log in with your new password.</p>
          <Link
            href="/login"
            className="heard-glass-action flex h-12 w-full items-center justify-center text-base font-medium"
          >
            Log in
          </Link>
        </div>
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
              } else if (!emailProof) {
                const result = await securityRequest({ action: 'reset.verify', challengeId, code })
                setEmailProof({ challengeId: result.challengeId!, code: result.code! })
                setCode('')
                const enrolled = result.methods ?? []
                setMethods(enrolled)
                setFactor({ type: (enrolled[0] as Factor['type']) ?? 'totp', code: '' })
                setMessage(
                  enrolled.length
                    ? 'Email verified. Complete two-step verification and choose a new password.'
                    : 'Email verified. Choose a new password.',
                )
              } else {
                if (password !== confirm) throw new Error('The passwords do not match.')
                const result = await securityRequest({
                  action: 'reset.finish',
                  ...(emailProof ?? { challengeId, code }),
                  newPassword: password,
                  ...(methods.length ? { factor } : {}),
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
                <>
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
                  {methods.length > 0 && (
                    <SecurityFactor
                      methods={methods}
                      value={factor}
                      onChange={setFactor}
                      busy={busy}
                      onSendCode={async () => {
                        setError(null)
                        setBusy(true)
                        try {
                          const result = await securityRequest({
                            action: 'reset.sms',
                            ...(emailProof ?? { challengeId, code }),
                          })
                          setEmailProof({ challengeId: result.challengeId!, code: result.code! })
                          setMessage(
                            'Email verified. Enter the SMS code and choose a new password.',
                          )
                          setFactor({ type: 'sms', code: '', challengeId: result.smsChallengeId })
                          return {
                            challengeId: result.smsChallengeId,
                            deliveryReceipt: result.deliveryReceipt,
                          }
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Could not send code.')
                        } finally {
                          setBusy(false)
                        }
                      }}
                    />
                  )}
                </>
              )}
              <p className="text-sm text-gray-500">
                Your message recovery key is separate. Keep it to restore encrypted history on a new
                device.
              </p>
            </>
          )}
          <FormError message={error} />
          <PrimaryButton disabled={busy}>
            {busy
              ? 'Please wait…'
              : emailProof
                ? 'Change password'
                : challengeId
                  ? 'Verify email code'
                  : 'Send email code'}
          </PrimaryButton>
          <div className="text-center">
            <Link href="/login" className="inline-flex min-h-11 items-center text-sm underline">
              Back to log in
            </Link>
          </div>
          {challengeId && (
            <button
              type="button"
              disabled={busy}
              className="underline text-sm"
              onClick={() => {
                setChallengeId(null)
                setEmailProof(null)
                setCode('')
                setPassword('')
                setConfirm('')
                setMethods([])
                setMessage('')
                setError(null)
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
