'use client'

import Image from 'next/image'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { Field, FormError, PrimaryButton, SecondaryButton } from './auth-form'
import { SecurityFactor } from './security-factor'
import { SettingsSection } from './workspace-layout'
import {
  SecurityRequestError,
  securityRequest,
  type Factor,
  type SecuritySummary,
} from '@/lib/client/security-api'

type Task = 'emailFactor' | 'phone' | 'email' | 'totp' | 'backup' | 'disable'
type Pending = { id: string; qr?: string; secret?: string }
const actionStyle =
  'settings-secondary self-start rounded-full border border-current/20 px-4 text-sm font-medium hover:bg-current/5'

export function AccountSecuritySettings({
  summary,
  refresh,
}: {
  summary: SecuritySummary
  refresh: (returnFocus: string) => void
}) {
  const [editing, setEditing] = useState<Task | null>(null)
  const [usualMethod, setUsualMethod] = useState(summary.usualMethod)
  const [confirmedUntil, setConfirmedUntil] = useState(summary.confirmedUntil ?? 0)
  useEffect(() => {
    if (!confirmedUntil) return
    const timer = setTimeout(() => setConfirmedUntil(0), Math.max(0, confirmedUntil - Date.now()))
    return () => clearTimeout(timer)
  }, [confirmedUntil])
  const triggers = useRef<Partial<Record<Task, HTMLButtonElement | null>>>({})
  const enabled = summary.smsEnabled || summary.totpEnabled || !!summary.emailEnabled
  const methods: { task: Task; title: string; status: string; action: string }[] = [
    {
      task: 'phone',
      title: 'SMS verification',
      status: summary.smsEnabled
        ? 'Enabled' + (summary.phone ? ' · ending in ' + summary.phone.slice(-4) : '')
        : 'Receive a sign-in code by text message.',
      action: summary.smsEnabled ? 'Change mobile number' : 'Set up SMS',
    },
    {
      task: 'emailFactor',
      title: 'Email verification',
      status: summary.emailEnabled
        ? 'Enabled · ' + summary.email
        : summary.email
          ? 'Receive a sign-in code at your verified email.'
          : 'Verify your recovery email to use it for sign-in.',
      action: summary.emailEnabled
        ? summary.smsEnabled || summary.totpEnabled
          ? 'Turn off email codes'
          : ''
        : summary.email
          ? 'Set up email codes'
          : 'Verify recovery email',
    },
    {
      task: 'totp',
      title: 'Authenticator app',
      status: summary.totpEnabled ? 'Enabled' : 'Get sign-in codes from your authenticator app.',
      action: summary.totpEnabled ? 'Replace authenticator' : 'Set up authenticator',
    },
  ]
  if (enabled)
    methods.push({
      task: 'backup',
      title: 'Backup codes',
      status: `${summary.backupCodesRemaining} unused. Each code can be used once to sign in.`,
      action: 'Generate replacement codes',
    })

  function control(task: Task, label: string, title?: string) {
    if (editing === task)
      return (
        <SecurityEditor
          task={task}
          title={title}
          confirmedUntil={confirmedUntil}
          usualMethod={usualMethod}
          onConfirm={(until, method) => {
            setConfirmedUntil(until)
            if (method === 'sms' || method === 'totp' || method === 'email') setUsualMethod(method)
          }}
          summary={summary}
          onClose={(changed) => {
            setEditing(null)
            if (changed)
              refresh(
                task === 'disable' || task === 'emailFactor' ? 'manage-phone' : 'manage-' + task,
              )
            else requestAnimationFrame(() => triggers.current[task]?.focus())
          }}
        />
      )
    return (
      <button
        type="button"
        id={'manage-' + task}
        className={actionStyle}
        ref={(el) => {
          triggers.current[task] = el
        }}
        onClick={() => setEditing(task)}
      >
        {label}
      </button>
    )
  }

  return (
    <div className="workspace-form space-y-4">
      {editing !== 'email' && (
        <SettingsSection
          title="Two-step verification"
          description={
            editing
              ? undefined
              : enabled
                ? 'On for this account.'
                : 'Off. Set up a sign-in method below.'
          }
        >
          <div className="divide-y divide-current/15">
            {methods
              .filter(({ task }) => !editing || editing === task)
              .map(({ task, title, status, action }) => (
                <div key={task} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  {editing ? (
                    control(task, action, title)
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-x-4">
                      <div>
                        <h3 className="text-sm font-semibold">{title}</h3>
                        <p className="settings-description">{status}</p>
                      </div>
                      {action &&
                        (task === 'emailFactor' && !summary.email ? (
                          <button
                            type="button"
                            className={actionStyle}
                            onClick={() => setEditing('email')}
                          >
                            {action}
                          </button>
                        ) : (
                          control(task, action)
                        ))}
                    </div>
                  )}
                </div>
              ))}
            {enabled && (!editing || editing === 'disable') && (
              <div className="pt-3 first:pt-0">
                {editing === 'disable' && (
                  <>
                    <h3 className="text-sm font-semibold">Turn off two-step verification</h3>
                    <p className="settings-description mb-4">
                      This turns off all sign-in codes and revokes all backup codes.
                    </p>
                  </>
                )}
                {control('disable', 'Turn off two-step verification')}
              </div>
            )}
          </div>
        </SettingsSection>
      )}
      {(!editing || editing === 'email') && (
        <SettingsSection
          layout="split"
          title="Recovery email"
          description={
            editing
              ? undefined
              : summary.email
                ? 'Verified · ' + summary.email
                : 'Add a verified email to recover your account.'
          }
        >
          <div className={editing ? undefined : 'flex justify-end'}>
            {control('email', summary.email ? 'Change recovery email' : 'Add recovery email')}
          </div>
        </SettingsSection>
      )}
    </div>
  )
}

function SecurityEditor({
  task,
  title,
  summary,
  onClose,
  confirmedUntil,
  onConfirm,
  usualMethod,
}: {
  task: Task
  title?: string
  summary: SecuritySummary
  confirmedUntil: number
  usualMethod?: Factor['type']
  onConfirm: (until: number, method?: Factor['type']) => void
  onClose: (refresh: boolean) => void
}) {
  const [password, setPassword] = useState('')
  const [destination, setDestination] = useState(task === 'email' ? (summary.email ?? '') : '')
  const [factor, setFactor] = useState<Factor>({
    type: usualMethod ?? (summary.totpEnabled ? 'totp' : summary.smsEnabled ? 'sms' : 'email'),
    code: '',
  })
  const [pending, setPending] = useState<Pending | null>(null)
  const [code, setCode] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle')
  const [finished, setFinished] = useState<{ message: string; codes?: string[] } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const enabled = summary.smsEnabled || summary.totpEnabled || !!summary.emailEnabled
  const email = task === 'email'
  const confirming = !email && !confirmedUntil && !pending && !finished
  const showPassword = !pending && (email || (confirming && !enabled))
  const showFactor = enabled && (email || confirming)
  const isDestination = task === 'phone' || task === 'email'
  const needsFactor =
    enabled &&
    (!factor.code.trim() ||
      ((factor.type === 'sms' || factor.type === 'email') && !factor.challengeId))
  useEffect(() => {
    const target =
      root.current?.querySelector<HTMLElement>('[data-step-heading], input, select') ??
      root.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
    target?.focus()
  }, [pending, finished, confirming])

  async function copyCodes() {
    if (!finished?.codes) return
    try {
      await navigator.clipboard.writeText(finished.codes.join('\n'))
      setCopyState('copied')
    } catch {
      setCopyState('manual')
    }
  }

  async function submit() {
    if (confirming) {
      const result = await securityRequest(
        { action: 'settings.confirm', ...(enabled ? { factor } : { password }) },
        true,
      )
      if (!result.confirmedUntil) throw new Error('Could not confirm your identity.')
      setPassword('')
      setFactor({ type: factor.type, code: '' })
      onConfirm(result.confirmedUntil, enabled ? factor.type : undefined)
      return
    }
    const proof = email ? { password, ...(enabled ? { factor } : {}) } : {}
    const body = pending
      ? { action: task + '.verify', challengeId: pending.id, code }
      : task === 'backup'
        ? { action: 'backup.regenerate', ...proof }
        : task === 'emailFactor' && summary.emailEnabled
          ? { action: 'emailFactor.disable', ...proof }
          : task === 'disable'
            ? { action: 'mfa.disable', ...proof }
            : {
                action: task + '.start',
                ...proof,
                ...(isDestination ? { [task]: destination.trim() } : {}),
              }
    const result = await securityRequest(body, true)
    setPassword('')
    setFactor({ type: factor.type, code: '' })
    setCode('')
    if (
      pending ||
      task === 'backup' ||
      task === 'disable' ||
      (task === 'emailFactor' && summary.emailEnabled)
    ) {
      setPending(null)
      setFinished({
        message: result.message ?? 'Security settings updated.',
        codes: result.backupCodes,
      })
    } else {
      let qr: string | undefined
      if (result.uri) qr = await QRCode.toDataURL(result.uri).catch(() => undefined)
      setPending({ id: result.challengeId!, secret: result.secret, qr })
    }
  }

  async function run<T>(action: () => Promise<T>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      return await action()
    } catch (err) {
      if (err instanceof SecurityRequestError && err.status === 428) onConfirm(0)
      setError(err instanceof Error ? err.message : 'Could not update security settings.')
    } finally {
      setBusy(false)
    }
  }

  const submitLabel = confirming
    ? 'Confirm and continue'
    : pending
      ? task === 'phone'
        ? 'Verify mobile number'
        : 'Verify code'
      : task === 'phone'
        ? 'Send code to mobile number'
        : task === 'emailFactor' && summary.emailEnabled
          ? 'Turn off email codes'
          : task === 'email' || task === 'emailFactor'
            ? 'Send email code'
            : task === 'totp'
              ? 'Connect authenticator'
              : task === 'disable'
                ? 'Confirm and turn off'
                : 'Replace backup codes'

  const ready = confirming
    ? enabled
      ? !needsFactor
      : !!password
    : pending
      ? !!code.trim()
      : (!email || (!!password && !needsFactor)) && (!isDestination || !!destination.trim())
  return (
    <div ref={root}>
      {finished ? (
        <div className="space-y-3">
          <h3 tabIndex={-1} data-step-heading className="font-semibold">
            {finished.codes ? 'Backup codes' : finished.message}
          </h3>
          {finished.codes && (
            <>
              <p className="text-sm">
                Save these in your password manager before closing.
                {task === 'backup' && ' They replace your previous set.'}
              </p>
              {copyState === 'manual' ? (
                <label className="block text-sm">
                  Copy the selected codes manually.
                  <textarea
                    readOnly
                    rows={finished.codes.length}
                    value={finished.codes.join('\n')}
                    ref={(field) => {
                      if (field) {
                        field.focus()
                        field.select()
                      }
                    }}
                    className="mt-2 block w-full rounded-lg border border-current/15 p-3 font-mono"
                  />
                </label>
              ) : (
                <ul
                  aria-label="New backup codes"
                  className="grid gap-x-4 gap-y-2 rounded-lg border border-current/15 p-3 font-mono text-sm sm:grid-cols-2"
                >
                  {finished.codes.map((value) => (
                    <li className="break-all" key={value}>
                      {value}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {finished.codes && (
              <SecondaryButton onClick={copyCodes}>
                <span aria-live="polite">
                  {copyState === 'copied' ? 'Copied' : 'Copy all codes'}
                </span>
              </SecondaryButton>
            )}
            <PrimaryButton type="button" onClick={() => onClose(true)}>
              Done
            </PrimaryButton>
          </div>
        </div>
      ) : (
        <form
          method="post"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) void run(submit)
          }}
        >
          {title && <h3 className="text-sm font-semibold">{title}</h3>}
          <fieldset disabled={busy} className="min-w-0 space-y-4">
            {pending ? (
              <>
                <h3 data-step-heading tabIndex={-1} className="font-medium">
                  {task === 'totp' ? 'Add Heard to your authenticator' : 'Enter the code we sent'}
                </h3>
                {task === 'totp' ? (
                  <>
                    {pending.qr && (
                      <Image
                        unoptimized
                        src={pending.qr}
                        alt="Authenticator setup QR code"
                        width={220}
                        height={220}
                      />
                    )}
                    <p className="text-sm">You can also enter this setup key manually.</p>
                    <p className="break-all font-mono text-sm">{pending.secret}</p>
                  </>
                ) : (
                  <p className="text-sm">
                    Sent to {task === 'emailFactor' ? summary.email : destination.trim()}.
                  </p>
                )}
                <Field
                  id="enrollment-code"
                  label={
                    task === 'totp'
                      ? 'Authenticator code'
                      : task === 'phone'
                        ? 'SMS code'
                        : 'Email code'
                  }
                  value={code}
                  onChange={setCode}
                  autoComplete="one-time-code"
                />
              </>
            ) : (
              <>
                {!confirming && isDestination && (
                  <Field
                    id="security-destination"
                    label={task === 'phone' ? 'Mobile number' : 'Recovery email'}
                    type={task === 'phone' ? 'tel' : 'email'}
                    autoComplete={task === 'phone' ? 'tel' : 'email'}
                    value={destination}
                    onChange={setDestination}
                    hint={
                      task === 'phone'
                        ? 'Include the country code, for example +61412345678.'
                        : undefined
                    }
                  />
                )}
                {!confirming && task === 'emailFactor' && !summary.emailEnabled && (
                  <p className="text-sm">
                    Send a code to {summary.email} to enable email verification. Keep a backup code
                    for password recovery.
                  </p>
                )}
                {!confirming && task === 'backup' && (
                  <p className="text-sm">
                    Replacing your backup codes invalidates the old set immediately.
                  </p>
                )}
                {showPassword && (
                  <Field
                    hint={
                      confirming
                        ? 'Confirm your identity before setting up your first verification method.'
                        : undefined
                    }
                    id="security-password"
                    label="Current password"
                    value={password}
                    onChange={setPassword}
                    type="password"
                    autoComplete="current-password"
                  />
                )}
                {showFactor && (
                  <>
                    {email && (
                      <p className="text-sm">
                        Confirm this change with an existing verification method.
                      </p>
                    )}
                    <SecurityFactor
                      value={factor}
                      onChange={setFactor}
                      busy={busy}
                      confirmation={confirming}
                      canSendCode={!showPassword || !!password}
                      methods={[
                        ...(summary.totpEnabled ? ['totp'] : []),
                        ...(summary.smsEnabled ? ['sms'] : []),
                        ...(summary.emailEnabled ? ['email'] : []),
                        ...(summary.backupCodesRemaining ? ['backup'] : []),
                      ]}
                      onSendCode={() =>
                        run(async () => {
                          const result = await securityRequest(
                            {
                              action: factor.type === 'email' ? 'step.email' : 'step.sms',
                              ...(showPassword ? { password } : {}),
                            },
                            true,
                          )
                          setFactor({
                            type: factor.type,
                            code: '',
                            challengeId: result.challengeId,
                          })
                          return result
                        })
                      }
                    />
                  </>
                )}
              </>
            )}
          </fieldset>
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <PrimaryButton disabled={busy || !ready}>
              {busy ? 'Working…' : submitLabel}
            </PrimaryButton>
            <SecondaryButton disabled={busy} onClick={() => onClose(!!pending)}>
              Cancel
            </SecondaryButton>
          </div>
        </form>
      )}
    </div>
  )
}
