'use client'
import { useEffect, useState } from 'react'
import { SettingsSection } from './workspace-layout'
import { memberOAuth, type MemberGrant } from '@/lib/client/profile-oauth'
import type { ProfileProposal } from '@/lib/profile-oauth'

export function LivenProposal({
  onReview,
  ready,
  userId,
  appliedId,
}: {
  onReview: (proposal: ProfileProposal, id: string) => void
  ready: boolean
  userId: string
  appliedId: string | null
}) {
  const [grant, setGrant] = useState<MemberGrant | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    memberOAuth<{ grant: MemberGrant | null }>()
      .then(({ grant }) => {
        if (active) setGrant(grant)
      })
      .catch(() => {
        if (active) setError('Could not load connected apps.')
      })
    return () => {
      active = false
    }
  }, [userId, appliedId])
  async function remove(revoke: boolean) {
    setBusy(true)
    setError('')
    try {
      await memberOAuth(
        revoke ? { action: 'revoke' } : { action: 'dismiss', id: grant?.proposal_id },
      )
      setGrant(revoke ? null : { ...grant!, proposal: null, proposal_id: null })
    } catch {
      setError('Could not update the connection. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <LivenAccessPanel
      connected={!!grant}
      pending={!!grant?.proposal && grant.proposal_id !== appliedId}
      ready={ready}
      busy={busy}
      error={error}
      onReview={() => {
        if (grant?.proposal && grant.proposal_id) onReview(grant.proposal, grant.proposal_id)
      }}
      onRemove={remove}
    />
  )
}
export function LivenAccessPanel({
  connected,
  pending,
  ready,
  busy,
  error,
  onReview,
  onRemove,
}: {
  connected: boolean
  pending: boolean
  ready: boolean
  busy: boolean
  error: string
  onReview: () => void
  onRemove: (revoke: boolean) => void
}) {
  if (!connected && !error) return null
  return (
    <SettingsSection title="Connected apps">
      {connected && (
        <div className="space-y-3">
          <h3 className="font-semibold">Liven</h3>
          {pending ? (
            <>
              <p>Review Liven’s suggestion in your profile editor before saving.</p>
              <div className="flex flex-wrap gap-2">
                <button
                  className="settings-secondary min-h-11 rounded-full px-4 py-2"
                  disabled={!ready || busy}
                  onClick={onReview}
                >
                  Review suggestion
                </button>
                <button className="min-h-11 px-3" disabled={busy} onClick={() => onRemove(false)}>
                  Dismiss
                </button>
              </div>
            </>
          ) : (
            <p>No pending suggestion.</p>
          )}
          <button
            className="settings-secondary min-h-11 rounded-full px-4 py-2"
            disabled={busy}
            onClick={() => onRemove(true)}
          >
            Disconnect Liven
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </SettingsSection>
  )
}
