import Link from 'next/link'
import type { ReactNode } from 'react'
import type { ProfileRelation } from '@heard/core'
import { PrimaryButton, SecondaryButton } from '@/components/auth-form'

export type ProfileCardActionsProps = {
  messageDescription?: ReactNode
  agentSettingsHref?: string
  relation: ProfileRelation
  /** You blocked this person. */
  blocked: boolean
  /** This person blocked you. */
  blockedBy: boolean
  /** You follow their public posts. */
  following: boolean
  /** They have a public profile you could follow. */
  publicExists: boolean
  busy: boolean
  /** The client is signed in and synced, so actions can run. */
  ready: boolean
  /** Their profile is still loading, so a connection request cannot be sent yet. */
  profileLoading?: boolean
  /** Shown first on your own profile (the post composer). */
  children?: ReactNode
  onConnect: () => void
  onMessage: () => void
  onDisconnect: () => void
  onFollow: () => void
  onUnfollow: () => void
  onBlock: () => void
  onUnblock: () => void
  onReport: () => void
}

// Secondary actions share one quiet row of text links so the main action (Message, Connect,
// Follow) stays the only prominent button. Each link keeps a 44px touch target.
const QUIET_ACTION =
  'inline-flex min-h-11 items-center rounded underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current disabled:opacity-60'

export function ProfileCardActions({
  messageDescription,
  agentSettingsHref,
  relation,
  blocked,
  blockedBy,
  following,
  publicExists,
  busy,
  ready,
  profileLoading = false,
  children,
  onConnect,
  onMessage,
  onDisconnect,
  onFollow,
  onUnfollow,
  onBlock,
  onUnblock,
  onReport,
}: ProfileCardActionsProps) {
  const other = relation !== 'self'
  const active = !blocked && !blockedBy
  const showDisconnect =
    active && (relation === 'connected' || relation === 'connecting' || relation === 'requested')
  const showUnfollow = !blockedBy && other && following
  const showSafety = !blocked && other
  return (
    <div data-testid="profile-actions" className="mt-4 w-full space-y-3">
      {children}
      {blocked ? <SecondaryButton onClick={onUnblock}>Unblock</SecondaryButton> : null}
      {active && relation === 'none' ? (
        <PrimaryButton
          type="button"
          disabled={busy || !ready || profileLoading}
          onClick={onConnect}
        >
          Connect
        </PrimaryButton>
      ) : null}
      {active && relation === 'requested' ? (
        <PrimaryButton type="button" disabled>
          Connection requested
        </PrimaryButton>
      ) : null}
      {active && (relation === 'connected' || relation === 'connecting') ? (
        <>
          <PrimaryButton type="button" disabled={busy || !ready} onClick={onMessage}>
            Message
          </PrimaryButton>
          {messageDescription}
        </>
      ) : null}
      {!blockedBy && other && publicExists && !following ? (
        <SecondaryButton onClick={onFollow}>Follow public posts</SecondaryButton>
      ) : null}
      {agentSettingsHref || showDisconnect || showUnfollow || showSafety ? (
        <div
          data-testid="profile-quiet-actions"
          className="flex flex-wrap items-center gap-x-2 text-sm"
        >
          {agentSettingsHref && (
            <Link href={agentSettingsHref} className={QUIET_ACTION}>
              Settings
            </Link>
          )}
          {showDisconnect ? (
            <button
              type="button"
              disabled={busy || !ready}
              onClick={onDisconnect}
              className={QUIET_ACTION}
            >
              {relation === 'requested' ? 'Cancel request' : 'Disconnect'}
            </button>
          ) : null}
          {showUnfollow ? (
            <button type="button" onClick={onUnfollow} className={QUIET_ACTION}>
              Unfollow
            </button>
          ) : null}
          {showSafety ? (
            <>
              <button
                type="button"
                data-testid="block"
                onClick={onBlock}
                className={`${QUIET_ACTION} text-red-600`}
              >
                Block
              </button>
              <button
                type="button"
                data-testid="report-person"
                onClick={onReport}
                className={QUIET_ACTION}
              >
                Report
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
