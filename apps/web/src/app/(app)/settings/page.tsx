'use client'
import { Appeals } from '@/components/publication-origin'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { isPersonaUserId, localpart, isProfilePublic } from '@heard/core'
import { setProfileVisibility } from '@/lib/client/profile-account'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { signOutOfBrowser } from '@/lib/client/heard'
import { SessionConnectionError } from '@/components/session-connection-error'
import { PostVisibilitySettings } from '@/components/post-visibility-settings'
import { SettingsShell } from '@/components/settings-shell'
import { SettingsSection } from '@/components/workspace-layout'
import { ShareLink } from '@/components/share-link'
import { DeveloperResources } from '@/components/developer-resources'
import { AppearanceSelector } from '@/components/appearance'
import { setAiDirectoryVisibility } from '@/lib/client/ai-directory'

export default function SettingsPage() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [signingOut, setSigningOut] = useState(false)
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
    }
    void load()
    return () => {
      active = false
    }
  }, [heard])
  return (
    <SettingsShell
      heard={heard}
      title="Settings"
      intro="Your profile, preferences and account."
      active="/settings"
    >
      <div className="space-y-6">
        {error ? (
          <SessionConnectionError message={error} />
        ) : (
          failure && <p role="alert">{failure}</p>
        )}
        <Link href="/welcome" className="inline-flex min-h-11 items-center text-sm underline">
          Open setup guide
        </Link>
        <SettingsSection
          title="Appearance"
          description="Choose how Heard looks on this device."
          layout="split"
        >
          <AppearanceSelector compact hideLegend />
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Auto follows your device. Your choice is saved in this browser.
          </p>
        </SettingsSection>
        {heard && <Appeals heard={heard} />}
        <PostVisibilitySettings key={heard?.userId} heard={heard} disabled={signingOut} />
        <SettingsSection
          title="Profile visibility"
          description="Choose who can discover your public posts."
          layout="split"
        >
          <label className="flex min-h-11 items-start gap-3">
            <input
              type="checkbox"
              data-testid="public-toggle"
              checked={heard ? isProfilePublic(heard.matrix) : false}
              disabled={busy || signingOut || !heard}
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
                  await setProfileVisibility(heard.matrix, on, profile?.displayName ?? undefined)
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
              <span className="block text-sm text-gray-500 dark:text-gray-400">
                {!heard ? (
                  'Profile visibility is unavailable.'
                ) : isProfilePublic(heard.matrix) ? (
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
        </SettingsSection>
        <SettingsSection
          title="Your account"
          layout="split"
          description={
            heard
              ? `Signed in as @${localpart(heard.userId)}. Share your link so people can connect with you.`
              : undefined
          }
        >
          {heard && <ShareLink url={`${window.location.origin}/u/${localpart(heard.userId)}`} />}
          <button
            disabled={signingOut}
            className="settings-button self-start disabled:opacity-50"
            onClick={async () => {
              setSigningOut(true)
              try {
                await signOutOfBrowser(heard)
              } finally {
                // Release this tab’s client and crypto store before the next login.
                window.location.replace('/login')
              }
            }}
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </SettingsSection>
        <DeveloperResources />
      </div>
    </SettingsShell>
  )
}
