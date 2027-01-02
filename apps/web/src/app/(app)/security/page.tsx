'use client'

import { useEffect, useRef, useState } from 'react'
import { MessagePasskeySettings } from '@/components/message-passkey'
import { AccountSecuritySettings } from '@/components/account-security-settings'
import { FormError } from '@/components/auth-form'
import { SettingsShell } from '@/components/settings-shell'
import { useHeard } from '@/lib/client/use-heard'
import { securityRequest, type SecuritySummary } from '@/lib/client/security-api'

export default function SecurityPage() {
  const { heard, error: connectionError } = useHeard()
  const [summary, setSummary] = useState<SecuritySummary | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const focusAfterLoad = useRef('')
  function refresh(target = '') {
    focusAfterLoad.current = target
    setSummary(null)
    setError('')
    setRevision((value) => value + 1)
  }
  useEffect(() => {
    if (!heard) return
    let active = true
    securityRequest<SecuritySummary>(undefined, true)
      .then((data) => {
        if (active) setSummary(data)
      })
      .catch((err) => {
        if (active)
          setError(err instanceof Error ? err.message : 'Could not load security settings.')
      })
    return () => {
      active = false
    }
  }, [heard, revision])
  useEffect(() => {
    if (summary && focusAfterLoad.current) {
      document.getElementById(focusAfterLoad.current)?.focus()
      focusAfterLoad.current = ''
    }
  }, [summary])
  return (
    <SettingsShell
      heard={heard}
      active="/security"
      title="Account security"
      intro="Manage how you sign in and recover your account."
    >
      <FormError message={error || connectionError} />
      {error && (
        <button className="self-start underline" onClick={() => refresh()}>
          Try again
        </button>
      )}
      {summary ? (
        <AccountSecuritySettings summary={summary} refresh={refresh} />
      ) : (
        !error && !connectionError && <p role="status">Loading security settings…</p>
      )}
      {heard && <MessagePasskeySettings heard={heard} key={heard.userId} />}
    </SettingsShell>
  )
}
