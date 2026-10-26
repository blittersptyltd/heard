'use client'

import { SettingsShell } from '@/components/settings-shell'
import { ProfileEditor } from '@/components/profile-editor'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { hasChosenName, loadOwnProfile } from '@/lib/client/profile'
import { AuthShell, Field, FormError, PrimaryButton, SecondaryButton } from '@/components/auth-form'
import { useMediaUrl } from '@/lib/client/media'
import {
  saveWelcomeProfile,
  welcomeExitTarget,
  WelcomeProfileError,
} from '@/lib/client/welcome-profile'

export default function WelcomePage() {
  const router = useRouter()
  const pathname = usePathname()
  const editing = pathname === '/settings/profile'
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(null)
  const [canLeave, setCanLeave] = useState(false)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [photo, setPhoto] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const previewUrl = useRef<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const existingPreview = useMediaUrl(heard, existingAvatarUrl, 256)
  const shown = preview ?? existingPreview

  useEffect(() => {
    return () => {
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    ensureStarted()
      .then(async (client) => {
        if (cancelled) return
        if (!client) {
          router.replace('/login')
          return
        }
        const profile = await loadOwnProfile(client, { fresh: true })
        if (cancelled) return
        setHeard(client)
        setExistingAvatarUrl(profile.avatarUrl)
        setCanLeave(hasChosenName(profile))
        setProfileLoaded(true)
        if (hasChosenName(profile)) setDisplayName(profile.displayName ?? '')
      })
      .catch(() => setError('Could not connect. Try again shortly.'))
    return () => {
      cancelled = true
    }
  }, [router])

  function choosePhoto(file: File): void {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
    const url = URL.createObjectURL(file)
    previewUrl.current = url
    setPreview(url)
    setPhoto(file)
  }

  function leave(): void {
    if (busy) return
    const target = welcomeExitTarget(window.history.length)
    if (target === 'back') router.back()
    else router.push(target)
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    if (!heard) return
    setBusy('Saving…')
    try {
      await saveWelcomeProfile(heard, {
        displayName,
        photo,
        existingAvatarUrl,
      })
      router.replace('/home')
    } catch (err) {
      setError(
        err instanceof WelcomeProfileError
          ? err.message
          : 'Could not save your profile. Try again.',
      )
    } finally {
      setBusy(null)
    }
  }

  const initial = (displayName.trim() || '?').charAt(0).toUpperCase()

  const showEditWorkspace = editing || canLeave
  const Shell = showEditWorkspace ? SettingsShell : AuthShell
  return (
    <Shell
      heard={heard}
      active="/settings/profile"
      title={showEditWorkspace ? 'Edit profile' : 'Welcome to heard'}
      intro="This is how family and friends will see you."
      leading={
        showEditWorkspace ? (
          <button
            type="button"
            data-testid="welcome-back"
            onClick={leave}
            disabled={busy !== null}
            className="-ml-2 self-start text-sm text-gray-500 disabled:opacity-60 dark:text-gray-400"
          >
            ← Back
          </button>
        ) : null
      }
    >
      <form onSubmit={onSubmit} className="workspace-form mt-8 space-y-6" noValidate>
        <div className="flex items-center gap-4">
          <label
            htmlFor="photo"
            aria-label={shown || existingAvatarUrl ? 'Change photo' : undefined}
            className="flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-gray-300 bg-gray-100 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
          >
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview or authenticated media
              <img
                src={shown}
                alt=""
                data-testid="avatar-preview"
                className="h-full w-full object-cover"
              />
            ) : existingAvatarUrl ? (
              <span className="text-lg font-medium text-gray-700 dark:text-gray-200">
                {initial}
              </span>
            ) : profileLoaded ? (
              'Add photo'
            ) : null}
          </label>
          <input
            id="photo"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) choosePhoto(file)
            }}
          />
          <div className="flex-1">
            <Field
              label="Your name"
              id="displayName"
              value={displayName}
              onChange={setDisplayName}
              autoComplete="name"
            />
          </div>
        </div>
        <FormError message={error} />
        <PrimaryButton disabled={busy !== null || !heard}>
          {busy ?? (heard ? 'Continue' : 'Connecting…')}
        </PrimaryButton>
        {showEditWorkspace ? (
          <SecondaryButton testId="welcome-cancel" onClick={leave} disabled={busy !== null}>
            Cancel
          </SecondaryButton>
        ) : null}
      </form>
      {heard && showEditWorkspace && (
        <div className="workspace-form">
          <ProfileEditor heard={heard} />
        </div>
      )}
    </Shell>
  )
}
