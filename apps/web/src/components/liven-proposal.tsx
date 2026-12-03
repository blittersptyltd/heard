'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { SettingsSection } from './workspace-layout'
import { memberOAuth, type MemberGrant } from '@/lib/client/profile-oauth'
import type { ProfileProposal } from '@/lib/profile-oauth'

/** Existing Liven callbacks land on the profile editor. Only pending edits belong here. */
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
    [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    memberOAuth<{ grant: MemberGrant | null }>()
      .then(({ grant }) => {
        if (active) setGrant(grant)
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [userId, appliedId])
  const draft = grant?.proposal,
    id = grant?.proposal_id
  useEffect(() => {
    if (draft && window.location.hash === '#liven-suggestion')
      document.getElementById('liven-suggestion')?.scrollIntoView()
  }, [draft])
  if (error)
    return (
      <p role="alert">
        Could not load Liven suggestions.{' '}
        <Link href="/settings/integrations" className="underline">
          Open Integrations
        </Link>
      </p>
    )
  if (!draft || !id || id === appliedId) return null
  return (
    <SettingsSection
      id="liven-suggestion"
      title="Suggested by Liven"
      description="Review these changes, then save your profile."
      layout="split"
    >
      <div className="space-y-2 break-words">
        {draft.image && (
          <img
            src={'data:image/png;base64,' + draft.image}
            width={64}
            height={64}
            alt="Suggested profile photo"
            className="size-16 rounded-full object-cover"
          />
        )}
        <p className="font-medium">{draft.displayName}</p>
        {draft.bio !== undefined && <p>{draft.bio || 'Remove your current bio'}</p>}
        <button className="settings-button" disabled={!ready} onClick={() => onReview(draft, id)}>
          Use in editor
        </button>
      </div>
    </SettingsSection>
  )
}
