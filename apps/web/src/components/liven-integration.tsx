'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { SettingsSection } from './workspace-layout'
import { memberOAuth, MemberOAuthError } from '@/lib/client/profile-oauth'

type Status = 'available' | 'authorized' | 'pending' | 'inactive'
type Summary = { proposal_id: string | null; authorizedUntil: string | null }
export function LivenIntegration() {
  const [grant, setGrant] = useState<Summary | null>()
  const [unavailable, setUnavailable] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    let active = true
    memberOAuth<{ grant: Summary | null }>(undefined, 'summary')
      .then((result) => {
        if (active) {
          setGrant(result.grant)
          setNow(Date.now())
        }
      })
      .catch((err) => {
        if (!active) return
        if (err instanceof MemberOAuthError && err.status === 404) setUnavailable(true)
        else setError('Could not load integrations.')
      })
    return () => {
      active = false
    }
  }, [revision])
  const expiry = Date.parse(grant?.authorizedUntil ?? '')
  useEffect(() => {
    if (!(expiry > now)) return
    const timer = window.setTimeout(() => setNow(Date.now()), expiry - now + 1)
    return () => window.clearTimeout(timer)
  }, [expiry, now])

  async function remove(action: 'dismiss' | 'revoke') {
    setBusy(true)
    setError('')
    try {
      await memberOAuth(action === 'dismiss' ? { action, id: grant?.proposal_id } : { action })
      setGrant(undefined)
      setRevision((value) => value + 1)
    } catch {
      setError('Could not update Liven access. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (unavailable) return <p>No integrations are available on this server.</p>
  if (grant === undefined)
    return error ? (
      <div>
        <p role="alert">{error}</p>
        <button
          className="settings-button"
          onClick={() => {
            setError('')
            setRevision((value) => value + 1)
          }}
        >
          Try again
        </button>
      </div>
    ) : (
      <p role="status">Loading integrations…</p>
    )
  const status = grant?.proposal_id
    ? 'pending'
    : expiry > now
      ? 'authorized'
      : grant
        ? 'inactive'
        : 'available'
  return <LivenIntegrationCard status={status} busy={busy} error={error} onRemove={remove} />
}

export function LivenIntegrationCard({
  status,
  busy,
  error,
  onRemove,
}: {
  status: Status
  busy: boolean
  error: string
  onRemove: (action: 'dismiss' | 'revoke') => void
}) {
  const descriptions = {
    available:
      'In Liven, open a character’s Heard tab to suggest a name, bio or photo for your profile.',
    authorized: 'Liven has permission to send one profile suggestion.',
    pending: 'A profile suggestion is ready to review.',
    inactive: 'Liven needs your approval to send another suggestion.',
  }
  return (
    <SettingsSection title="Liven" description={descriptions[status]} layout="split">
      <div className="flex flex-wrap items-center gap-2">
        {status === 'pending' ? (
          <>
            <Link className="settings-button" href="/settings/profile#liven-suggestion">
              Review suggestion
            </Link>
            <button className="settings-button" disabled={busy} onClick={() => onRemove('dismiss')}>
              Dismiss
            </button>
          </>
        ) : (
          <a className="settings-button" href="https://livenme.app/">
            Open Liven
          </a>
        )}
        {status !== 'available' && (
          <button className="settings-button" disabled={busy} onClick={() => onRemove('revoke')}>
            Disconnect Liven
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
    </SettingsSection>
  )
}
