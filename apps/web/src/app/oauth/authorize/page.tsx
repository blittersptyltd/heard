'use client'
import { useEffect, useState } from 'react'
import { AuthShell, PrimaryButton, SecondaryButton, Field, FormError } from '@/components/auth-form'
import { SecurityFactor } from '@/components/security-factor'
import { loadSession } from '@/lib/client/session'
import { securityRequest, type SecuritySummary, type Factor } from '@/lib/client/security-api'
import { memberOAuth, rememberOAuthRequest } from '@/lib/client/profile-oauth'
import { validAuthorization, profileCallback } from '@/lib/profile-oauth'

export default function Authorize() {
  const [member, setMember] = useState(''),
    [query, setQuery] = useState<string | null>(null),
    [summary, setSummary] = useState<SecuritySummary | null>(null)
  const [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' }),
    [password, setPassword] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function load() {
    const search = window.location.search
    setQuery(search)
    if (!validAuthorization(new URLSearchParams(search))) return
    const user = loadSession()?.userId
    if (!user) return
    setMember(user)
    try {
      const s = await securityRequest<SecuritySummary>(undefined, true)
      setSummary(s)
      setFactor({ type: s.usualMethod ?? 'totp', code: '' })
    } catch {
      setError('Sign in again to confirm your account.')
    }
  }
  useEffect(() => {
    void load()
  }, [])
  const params = new URLSearchParams(query ?? '')
  const methods = summary
    ? [
        ...(summary.totpEnabled ? ['totp'] : []),
        ...(summary.smsEnabled ? ['sms'] : []),
        ...(summary.emailEnabled ? ['email'] : []),
        ...(summary.backupCodesRemaining ? ['backup'] : []),
      ]
    : []
  const needsProof = summary && (summary.confirmedUntil ?? 0) <= Date.now()
  async function allow() {
    setBusy(true)
    setError('')
    try {
      if (needsProof)
        await securityRequest(
          { action: 'settings.confirm', ...(methods.length ? { factor } : { password }) },
          true,
        )
      const { redirect } = await memberOAuth<{ redirect: string }>({
        action: 'allow',
        query,
        member,
      })
      location.replace(redirect)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not connect.')
      if (!needsProof) await load()
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthShell title="Connect Liven to Heard">
      {query === null ? (
        <p role="status">Loading…</p>
      ) : !validAuthorization(params) ? (
        <p role="alert">This connection request is invalid. Start again from Liven.</p>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="break-words">
            Liven can send one suggested name, bio and photo{member ? ' for ' + member : ''}. You
            review the changes in Heard before saving.
          </p>
          <FormError message={error} />
          {!member || (!summary && error) ? (
            <PrimaryButton
              onClick={() => {
                rememberOAuthRequest(query)
                location.assign('/login')
              }}
            >
              Sign in to Heard
            </PrimaryButton>
          ) : summary ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault()
                void allow()
              }}
            >
              {needsProof &&
                (methods.length ? (
                  <SecurityFactor
                    value={factor}
                    onChange={setFactor}
                    confirmation
                    methods={methods}
                    busy={busy}
                    onSendCode={async () => {
                      const result = await securityRequest(
                        { action: factor.type === 'email' ? 'step.email' : 'step.sms' },
                        true,
                      )
                      setFactor({ ...factor, code: '', challengeId: result.challengeId })
                      return result
                    }}
                  />
                ) : (
                  <Field
                    id="confirm-password"
                    label="Confirm your password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={setPassword}
                  />
                ))}
              <PrimaryButton
                disabled={busy || !!(needsProof && !(methods.length ? factor.code : password))}
              >
                {busy ? 'Connecting…' : 'Allow proposal'}
              </PrimaryButton>
            </form>
          ) : (
            <p role="status">Checking your sign-in…</p>
          )}
          <SecondaryButton
            disabled={busy}
            onClick={() =>
              location.replace(profileCallback(params.get('state')!, { error: 'access_denied' }))
            }
          >
            Cancel
          </SecondaryButton>
        </div>
      )}
    </AuthShell>
  )
}
