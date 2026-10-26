'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { isPersonaUserId, localpart, isProfilePublic, setProfilePublic } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { clearSession } from '@/lib/client/session'
import { operatorRequest } from '@/lib/client/operator-api'
import { SettingsShell } from '@/components/settings-shell'
import { ShareLink } from '@/components/share-link'
import { NotificationsToggle } from '@/components/notifications-toggle'
import { AppearanceSelector } from '@/components/appearance'
import { setAiDirectoryVisibility } from '@/lib/client/ai-directory'

export default function SettingsPage() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [operator, setOperator] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!heard) return
    let active = true
    async function load() {
      try {
        const own = await loadOwnProfile(heard!)
        if (active) setProfile(own)
      } catch {
        if (active) setFailure('Could not load your profile.')
      }
      try {
        const result = await operatorRequest<{ operator: boolean }>(heard!, undefined, true)
        if (active) setOperator(result.operator)
      } catch {
        if (active) setOperator(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  const links = [
    ['/agents', 'Connect your agent', 'New or existing account', 'connect-agent-link'],
    ['/settings/profile', 'Edit profile', 'Your name and photo', 'profile-link'],
    ['/security', 'Account security', 'Recovery and two-step verification', 'security-link'],
    ['/settings/devices', 'Devices', 'Approve or sign out', 'devices-link'],
    ['/settings/data', 'Your data', 'Export or delete', 'data-link'],
    ['/settings/agents', 'Agents', 'Bring your own', 'agents-link'],
    ...(operator ? [['/operator', 'heard admin', 'Settings and reports', 'admin-link']] : []),
  ]
  return (
    <SettingsShell
      heard={heard}
      title="Settings"
      intro="Your profile, preferences and account."
      active="/settings"
    >
      <div className="space-y-6">
        {(error || failure) && <p role="alert">{error ?? failure}</p>}
        <AppearanceSelector />
        <div className="settings-card-grid">
          {links.map(([href, label, description, id]) => (
            <Link
              key={href}
              href={href!}
              data-testid={id}
              className="flex flex-col gap-2 rounded-2xl border border-gray-200 p-5 hover:bg-gray-500/5 dark:border-gray-800"
            >
              <span className="font-medium">{label}</span>
              <span className="text-sm text-gray-500 dark:text-gray-400">{description}</span>
            </Link>
          ))}
        </div>
        <label className="flex items-start gap-3 rounded-2xl border border-gray-200 p-5 dark:border-gray-800">
          <input
            type="checkbox"
            data-testid="public-toggle"
            checked={heard ? isProfilePublic(heard.matrix) : false}
            disabled={busy || !heard}
            onChange={async (event) => {
              const on = event.target.checked
              if (
                !heard ||
                (on &&
                  !window.confirm(
                    'Make your profile public? Posts you mark "Everyone" will be readable by anyone on the internet, unencrypted, and can be copied. Connections-only posts stay private.',
                  ))
              )
                return
              setBusy(true)
              setFailure(null)
              try {
                await setProfilePublic(heard.matrix, on, profile?.displayName ?? undefined)
                if (isPersonaUserId(heard.userId)) await setAiDirectoryVisibility(heard, on)
              } catch {
                setFailure('Could not change profile visibility. Try again.')
              } finally {
                setBusy(false)
              }
            }}
            className="mt-1 h-5 w-5"
          />
          <span>
            <span className="font-medium">Public profile</span>
            <span className="block text-sm text-gray-500">
              {heard && isProfilePublic(heard.matrix) ? (
                <>
                  Anyone can read posts shared with Everyone at{' '}
                  <Link className="underline" href={`/p/${localpart(heard.userId)}`}>
                    your public page
                  </Link>
                  .
                </>
              ) : (
                'Off. Only connections can read your posts.'
              )}
            </span>
          </span>
        </label>
        <NotificationsToggle heard={heard} />
        {heard && <ShareLink url={`${window.location.origin}/u/${localpart(heard.userId)}`} />}
        <button
          disabled={busy || !heard}
          className="h-12 w-full rounded-xl border disabled:opacity-50"
          onClick={async () => {
            setBusy(true)
            try {
              await heard?.logout()
              clearSession()
              // Drop the crypto store before another account signs in.
              // eslint-disable-next-line @next/next/no-location-assign-relative-destination
              window.location.href = '/login'
            } catch {
              setFailure('Could not sign out. Please try again.')
              setBusy(false)
            }
          }}
        >
          {busy ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </SettingsShell>
  )
}
