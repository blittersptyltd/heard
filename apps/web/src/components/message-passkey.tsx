'use client'

import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import {
  matchesRecoveryKey,
  createMessagePasskey,
  readMessagePasskey,
  saveMessagePasskey,
  supportsPasskeys,
  type PendingPasskey,
} from '@/lib/client/message-passkey'
import { Field, FormError, PrimaryButton, SecondaryButton } from './auth-form'
import { SettingsSection } from './workspace-layout'

export function PasskeySetup({
  heard,
  recovery,
  busy,
  setBusy,
  onSaved,
}: {
  heard: HeardClient
  recovery: string
  busy: boolean
  setBusy: (busy: boolean) => void
  onSaved: (backedUp: boolean) => void
}) {
  const [pending, setPending] = useState<PendingPasskey | null>(null)
  const [error, setError] = useState('')
  async function enroll() {
    setBusy(true)
    setError('')
    try {
      if (!pending) setPending(await createMessagePasskey(heard.userId))
      else onSaved((await saveMessagePasskey(heard, pending, recovery)).backedUp)
    } catch (err) {
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Passkey setup stopped. Try again or use your recovery key.'
          : pending
            ? 'Couldn’t confirm your passkey. Try again or save your recovery key.'
            : 'This passkey couldn’t protect your messages. Try a different password manager or save your recovery key.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600 dark:text-gray-300" role="status">
        {pending
          ? 'Use the passkey you just created to finish protecting your messages.'
          : 'Unlock messages with Face ID, a fingerprint or your screen lock. On a new phone you’ll need the same passkey in a compatible password manager.'}
      </p>
      <PrimaryButton type="button" disabled={busy} onClick={() => void enroll()}>
        {busy ? 'Waiting for your device…' : pending ? 'Confirm passkey' : 'Create a passkey'}
      </PrimaryButton>
      <FormError message={error} />
    </div>
  )
}

export function MessagePasskeySettings({ heard }: { heard: HeardClient }) {
  const [status, setStatus] = useState<'loading' | 'unsupported' | 'ready' | 'existing' | 'error'>(
    'loading',
  )
  const [key, setKey] = useState('')
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    let active = true
    readMessagePasskey(heard)
      .then((saved) => {
        if (active) setStatus(!supportsPasskeys() ? 'unsupported' : saved ? 'existing' : 'ready')
      })
      .catch(() => {
        if (active) setStatus('error')
      })
    return () => {
      active = false
    }
  }, [heard])

  function close() {
    setKey('')
    setChecked(false)
    setEditing(false)
    setError('')
  }
  async function check() {
    setBusy(true)
    try {
      const id = await heard.matrix.secretStorage.getDefaultKeyId()
      if (!id || !(await matchesRecoveryKey(heard.matrix, id, key))) throw new Error()
      setChecked(true)
      setError('')
    } catch {
      setError('Couldn’t verify that recovery key. Check the key and your connection.')
    } finally {
      setBusy(false)
    }
  }
  const existing = status === 'existing'
  return (
    <SettingsSection
      title="Message recovery"
      description="Use a passkey to unlock encrypted messages after you sign in. Your sign-in methods stay the same."
    >
      <div className="max-w-md space-y-3">
        {status === 'loading' ? (
          <p role="status">Checking passkey settings…</p>
        ) : status === 'unsupported' ? (
          <p>This browser doesn’t support passkeys.</p>
        ) : status === 'error' ? (
          <p role="alert">Couldn’t check your passkey. Reload to try again.</p>
        ) : !editing ? (
          <>
            <p role="status">
              {notice ||
                (existing
                  ? 'A message passkey is set up.'
                  : 'You’ll need your current recovery key to set this up.')}
            </p>
            <SecondaryButton
              onClick={() => {
                setEditing(true)
                setNotice('')
              }}
            >
              {existing ? 'Replace message passkey' : 'Set up message passkey'}
            </SecondaryButton>
          </>
        ) : (
          <>
            {existing && (
              <p>Once saved, the new passkey replaces the previous one for message recovery.</p>
            )}
            {checked ? (
              <PasskeySetup
                heard={heard}
                busy={busy}
                setBusy={setBusy}
                recovery={key}
                onSaved={(backedUp) => {
                  setStatus('existing')
                  setNotice(
                    backedUp
                      ? 'Message passkey saved.'
                      : 'Message passkey saved on this device. Keep your recovery key in case you lose this device.',
                  )
                  close()
                }}
              />
            ) : (
              <>
                <Field
                  label="Current recovery key"
                  id="message-recovery"
                  type="password"
                  autoComplete="off"
                  value={key}
                  onChange={setKey}
                  disabled={busy}
                />
                <FormError message={error} />
                <PrimaryButton
                  type="button"
                  disabled={busy || !key.trim()}
                  onClick={() => void check()}
                >
                  {busy ? 'Checking…' : 'Check recovery key'}
                </PrimaryButton>
              </>
            )}
            <SecondaryButton disabled={busy} onClick={close}>
              Cancel
            </SecondaryButton>
          </>
        )}
      </div>
    </SettingsSection>
  )
}
