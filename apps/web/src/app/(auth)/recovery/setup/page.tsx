'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import type { HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { supportsPasskeys } from '@/lib/client/message-passkey'
import { PasskeySetup } from '@/components/message-passkey'
import { useEffect, useState } from 'react'
import { clearPendingRecoveryKey, takePendingRecoveryKey } from '@/lib/client/recovery-pending'
import { AuthShell, PrimaryButton } from '@/components/auth-form'

export default function RecoverySetupPage() {
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [busy, setBusy] = useState(false)
  const [backedUp, setBackedUp] = useState<boolean | null>(null)
  const [recoveryKey, setRecoveryKey] = useState<string | null | undefined>(undefined)
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const pending = takePendingRecoveryKey()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading sessionStorage once on mount
    setRecoveryKey(pending)
    if (pending === null)
      window.location.href =
        resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
    if (pending && supportsPasskeys())
      void ensureStarted()
        .then(setHeard)
        .catch(() => {})
  }, [])

  if (!recoveryKey) return null

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(recoveryKey ?? '')
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <AuthShell
      title="Protect your messages"
      intro="Choose how to unlock older encrypted messages if you change phones or sign in again."
    >
      {heard && (
        <div className="mt-5">
          {backedUp === null ? (
            <PasskeySetup
              heard={heard}
              busy={busy}
              setBusy={setBusy}
              recovery={recoveryKey}
              onSaved={setBackedUp}
            />
          ) : (
            <p role="status">
              {backedUp
                ? 'Your passkey is ready. You can also save a recovery key as a backup.'
                : 'Your passkey works here, but your device hasn’t confirmed a backup. Save your recovery key too in case you lose this phone.'}
            </p>
          )}
        </div>
      )}
      <details className="mt-4" open={backedUp === false || undefined}>
        <summary className="min-h-12 cursor-pointer py-3 font-medium underline">
          Save a recovery key
        </summary>
        <p
          data-testid="recovery-key"
          className="mt-6 rounded-lg border border-gray-200 bg-gray-50 p-4 font-mono text-lg leading-8 tracking-wide break-all select-all dark:border-gray-800 dark:bg-gray-900"
        >
          {recoveryKey}
        </p>
        <button type="button" onClick={copy} className="mt-3 min-h-11 text-sm underline">
          {copied ? 'Copied' : 'Copy to clipboard'}
        </button>
        <div className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          Save this key in a safe place, such as your password manager. Heard can’t show it again or
          recover it for you.
        </div>
        {backedUp !== true && (
          <label className="mt-6 flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={saved}
              onChange={(e) => setSaved(e.target.checked)}
              className="mt-1 h-5 w-5"
            />
            <span>I have saved my recovery key somewhere safe.</span>
          </label>
        )}
      </details>
      <div className="mt-6">
        <PrimaryButton
          type="button"
          disabled={busy || (!saved && !backedUp)}
          onClick={() => {
            clearPendingRecoveryKey()
            const destination =
              resumeOAuthRequest() ?? profileExtension?.destinationAfterLogin() ?? '/home'
            window.location.href = destination === '/home' ? '/welcome' : destination
          }}
        >
          Continue
        </PrimaryButton>
      </div>
    </AuthShell>
  )
}
