'use client'
import { resumeOAuthRequest } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { clearPendingRecoveryKey, takePendingRecoveryKey } from '@/lib/client/recovery-pending'
import { AuthShell, PrimaryButton } from '@/components/auth-form'

export default function RecoverySetupPage() {
  const router = useRouter()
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
  }, [router])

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
      title="Your recovery key"
      intro="Your messages are encrypted on your devices. This key is the only way to read your history on a new device or if you lose this one."
    >
      <p
        data-testid="recovery-key"
        className="mt-6 rounded-lg border border-gray-200 bg-gray-50 p-4 font-mono text-lg leading-8 tracking-wide break-all select-all dark:border-gray-800 dark:bg-gray-900"
      >
        {recoveryKey}
      </p>
      <button type="button" onClick={copy} className="mt-3 text-sm underline">
        {copied ? 'Copied' : 'Copy to clipboard'}
      </button>
      <div className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
        heard cannot show this key again and cannot recover it for you. Write it down or put it in a
        password manager now.
      </div>
      <label className="mt-6 flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="mt-1 h-5 w-5"
        />
        <span>I have saved my recovery key somewhere safe.</span>
      </label>
      <div className="mt-6">
        <PrimaryButton
          type="button"
          disabled={!saved}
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
