'use client'
import { SettingsShell } from '@/components/settings-shell'
import { SettingsSection } from '@/components/workspace-layout'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { useHeard } from '@/lib/client/use-heard'
import {
  securityRequest,
  type SecuritySummary,
  type Factor,
  type SecurityResult,
} from '@/lib/client/security-api'
import { Field, FormError, PrimaryButton } from '@/components/auth-form'
import { SecurityFactor } from '@/components/security-factor'
export default function SecurityPage() {
  const { heard, error: connectionError } = useHeard()
  const [summary, setSummary] = useState<SecuritySummary | null>(null),
    [error, setError] = useState<string | null>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const [password, setPassword] = useState(''),
    [email, setEmail] = useState(''),
    [phone, setPhone] = useState(''),
    [code, setCode] = useState('')
  const [factor, setFactor] = useState<Factor>({ type: 'totp', code: '' }),
    [pending, setPending] = useState<{
      purpose: string
      id: string
      secret?: string
      qr?: string
    } | null>(null)
  const [codes, setCodes] = useState<string[]>([])
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        const data = await securityRequest<SecuritySummary>(undefined, true)
        if (active) {
          setSummary(data)
          setEmail(data.email ?? '')
          setPhone(data.phone ?? '')
          setFactor({ type: data.totpEnabled ? 'totp' : 'sms', code: '' })
        }
      } catch (err) {
        if (active)
          setError(err instanceof Error ? err.message : 'Could not load security settings.')
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  const enabled = !!(summary?.smsEnabled || summary?.totpEnabled)
  const step = { password, ...(enabled ? { factor } : {}) }
  async function act(body: Record<string, unknown>): Promise<SecurityResult | null> {
    setBusy(true)
    setError(null)
    setMessage('')
    try {
      const result = await securityRequest(body, true)
      if (result.message) setMessage(result.message)
      if (result.backupCodes) setCodes(result.backupCodes)
      if (body.action !== 'step.sms') setFactor({ ...factor, code: '' })
      if (
        String(body.action).endsWith('.verify') ||
        body.action === 'mfa.disable' ||
        body.action === 'backup.regenerate'
      ) {
        const updated = await securityRequest<SecuritySummary>(undefined, true)
        setSummary(updated)
        setFactor({
          type: updated.totpEnabled ? 'totp' : updated.smsEnabled ? 'sms' : 'totp',
          code: '',
        })
        if (body.action === 'mfa.disable') setCodes([])
        setPending(null)
        setCode('')
        setPassword('')
      }
      return result
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update security settings.')
      return null
    } finally {
      setBusy(false)
    }
  }
  return (
    <SettingsShell
      heard={heard}
      active="/security"
      title="Account security"
      intro="Verify a recovery email and choose how to protect new logins. Your message recovery key stays separate."
    >
      <div className="workspace-form space-y-6">
        <FormError message={error ?? connectionError} />
        {message && (
          <p
            role="status"
            className="rounded-lg bg-emerald-50 p-4 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"
          >
            {message}
          </p>
        )}
        {!summary && !error && <p role="status">Loading…</p>}
        {summary && (
          <>
            <SettingsSection
              layout="split"
              title="Confirm it’s you"
              description="Enter your current password to unlock the changes below."
            >
              <Field
                label="Current password"
                id="security-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={setPassword}
              />
              {enabled && (
                <SecurityFactor
                  value={factor}
                  onChange={setFactor}
                  busy={busy}
                  methods={[
                    ...(summary.totpEnabled ? ['totp'] : []),
                    ...(summary.smsEnabled ? ['sms'] : []),
                    'backup',
                  ]}
                  onSendSms={async () => {
                    const result = await act({ action: 'step.sms', password })
                    if (result)
                      setFactor({ type: 'sms', code: '', challengeId: result.challengeId })
                  }}
                />
              )}
              <p className="text-xs text-gray-500">
                Changing security settings requires your password and, when enabled, a fresh
                verification code.
              </p>
            </SettingsSection>
            {pending ? (
              <SettingsSection
                title={
                  pending.purpose === 'totp' ? 'Connect your authenticator' : 'Verify your code'
                }
              >
                {pending.qr && (
                  <>
                    <Image
                      unoptimized
                      src={pending.qr}
                      alt="Authenticator setup QR code"
                      width={220}
                      height={220}
                    />
                  </>
                )}
                {pending.secret && <p className="break-all font-mono text-sm">{pending.secret}</p>}
                <form
                  className="space-y-4"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    await act({
                      action: `${pending.purpose}.verify`,
                      challengeId: pending.id,
                      code,
                    })
                  }}
                >
                  <Field
                    label={
                      pending.purpose === 'totp'
                        ? 'Authenticator code'
                        : pending.purpose === 'email'
                          ? 'Email code'
                          : 'SMS code'
                    }
                    id="enrollment-code"
                    value={code}
                    onChange={setCode}
                    autoComplete="one-time-code"
                  />
                  <PrimaryButton disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</PrimaryButton>
                </form>
                <button
                  disabled={busy}
                  className="underline text-sm"
                  onClick={() => {
                    setPending(null)
                    setCode('')
                  }}
                >
                  Cancel setup
                </button>
              </SettingsSection>
            ) : (
              <>
                <SettingsSection
                  layout="split"
                  title="Recovery email"
                  description="Use a verified email to recover access to your account."
                >
                  <p className="text-sm">
                    {summary.email
                      ? `Verified: ${summary.email}`
                      : 'No recovery email verified yet.'}
                  </p>
                  <Field
                    label="Recovery email"
                    id="recovery-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={setEmail}
                  />
                  <PrimaryButton
                    type="button"
                    disabled={busy || !password || !email}
                    onClick={async () => {
                      const result = await act({ action: 'email.start', email, ...step })
                      if (result) setPending({ purpose: 'email', id: result.challengeId! })
                    }}
                  >
                    Verify email
                  </PrimaryButton>
                </SettingsSection>
                <SettingsSection
                  layout="split"
                  title="Authenticator app"
                  description="Protect new logins with a code from your authenticator."
                >
                  <p className="text-sm">
                    {summary.totpEnabled
                      ? 'Enabled.'
                      : 'Use an app such as Apple Passwords, Google Authenticator or 1Password.'}
                  </p>
                  <PrimaryButton
                    type="button"
                    disabled={busy || !password}
                    onClick={async () => {
                      const result = await act({ action: 'totp.start', ...step })
                      if (result?.uri) {
                        try {
                          setPending({
                            purpose: 'totp',
                            id: result.challengeId!,
                            secret: result.secret,
                            qr: await QRCode.toDataURL(result.uri),
                          })
                        } catch {
                          setPending({
                            purpose: 'totp',
                            id: result.challengeId!,
                            secret: result.secret,
                          })
                        }
                      }
                    }}
                  >
                    {summary.totpEnabled ? 'Replace authenticator' : 'Set up authenticator'}
                  </PrimaryButton>
                </SettingsSection>
                <SettingsSection
                  layout="split"
                  title="SMS verification"
                  description="Receive a verification code on your phone."
                >
                  <p className="text-sm">
                    {summary.smsEnabled
                      ? `Enabled: ${summary.phone}`
                      : 'Receive a code by text message when logging in.'}
                  </p>
                  <Field
                    label="Mobile number"
                    id="security-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={setPhone}
                    hint="Include the country code, for example +61412345678."
                  />
                  <PrimaryButton
                    type="button"
                    disabled={busy || !password || !phone}
                    onClick={async () => {
                      const result = await act({ action: 'phone.start', phone, ...step })
                      if (result) setPending({ purpose: 'phone', id: result.challengeId! })
                    }}
                  >
                    {summary.smsEnabled ? 'Change mobile number' : 'Verify and enable SMS'}
                  </PrimaryButton>
                </SettingsSection>
              </>
            )}
            {enabled && (
              <SettingsSection layout="split" title="Backup codes">
                <p className="text-sm">
                  {summary.backupCodesRemaining} unused codes. Each code works once, in place of
                  your authenticator or SMS.
                </p>
                <button
                  className="underline"
                  disabled={busy || !password}
                  onClick={() => void act({ action: 'backup.regenerate', ...step })}
                >
                  Generate replacement codes
                </button>
                <button
                  className="block text-sm text-red-600 underline"
                  disabled={busy || !password}
                  onClick={() => void act({ action: 'mfa.disable', ...step })}
                >
                  Disable two-step verification
                </button>
              </SettingsSection>
            )}
            {codes.length > 0 && (
              <section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-5 text-gray-900">
                <h2 className="text-lg font-medium">Save your backup codes</h2>
                <p className="text-sm">
                  These are shown once. Save them in your password manager. They are different from
                  your message recovery key.
                </p>
                <ul className="space-y-1 font-mono text-sm">
                  {codes.map((value) => (
                    <li key={value}>{value}</li>
                  ))}
                </ul>
                <button className="underline" onClick={() => setCodes([])}>
                  I’ve saved these codes
                </button>
              </section>
            )}
          </>
        )}
      </div>
    </SettingsShell>
  )
}
