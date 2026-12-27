'use client'

import { LivenProposal } from '@/components/liven-proposal'
import { memberOAuth } from '@/lib/client/profile-oauth'
import { profileExtension } from '@/plugins/installed-profile'
import { SettingsSection } from '@/components/workspace-layout'
import { SettingsShell } from '@/components/settings-shell'
import { ProfileEditor, type ProfileEditorHandle } from '@/components/profile-editor'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FediverseHandle } from '@/components/fediverse-handle'
import { isProfilePublic, type HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { hasChosenName, loadOwnProfile } from '@/lib/client/profile'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'
import { useMediaUrl } from '@/lib/client/media'
import { saveWelcomeProfile, WelcomeProfileError } from '@/lib/client/welcome-profile'

export default function WelcomePage() {
  const router = useRouter()
  const pathname = usePathname()
  const editing = pathname === '/settings/profile'
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [externallyManaged, setExternallyManaged] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(null)
  const [canLeave, setCanLeave] = useState(false)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [reviewId, setReviewId] = useState<string | null>(null),
    [appliedId, setAppliedId] = useState<string | null>(null)
  const [photo, setPhoto] = useState<File | null>(null)
  const [identityDirty, setIdentityDirty] = useState(false)
  const [preview, setPreview] = useState<string | null>(null)
  const previewUrl = useRef<string | null>(null)
  // A name typed before the saved profile arrives must not be overwritten by it.
  const nameTyped = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [profileEditorBusy, setProfileEditorBusy] = useState(false)
  const [profileEditorReady, setProfileEditorReady] = useState(false)
  const profileEditor = useRef<ProfileEditorHandle>(null)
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
        if (hasChosenName(profile) && !nameTyped.current) setDisplayName(profile.displayName ?? '')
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
    setIdentityDirty(true)
  }

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    setMessage(null)
    if (!heard) return
    setBusy('Saving…')
    try {
      if (showEditWorkspace && !(await profileEditor.current?.save())) return
      const saved =
        identityDirty || !editing
          ? await saveWelcomeProfile(heard, {
              displayName,
              photo,
              existingAvatarUrl,
            })
          : null
      if (editing) {
        if (saved) {
          setExistingAvatarUrl(saved.avatarUrl)
          setPhoto(null)
          setIdentityDirty(false)
          if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
          previewUrl.current = null
          setPreview(null)
        }
        setMessage('Profile saved.')
        if (reviewId) {
          try {
            await memberOAuth({ action: 'dismiss', id: reviewId })
            setAppliedId(reviewId)
          } catch {
            setMessage('Profile saved. You can dismiss the suggestion in Integrations.')
          }
          setReviewId(null)
        }
      } else {
        router.replace('/home')
      }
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
      title={showEditWorkspace ? 'Profile' : 'Welcome to heard'}
      intro="This is how family and friends will see you."
    >
      {editing && heard && location.origin === 'https://heardme.app' && (
        <LivenProposal
          userId={heard.userId}
          ready={profileLoaded && profileEditorReady && !externallyManaged}
          appliedId={appliedId}
          onReview={(draft, id) => {
            if (externallyManaged) return
            nameTyped.current = true
            setDisplayName(draft.displayName)
            setIdentityDirty(true)
            setReviewId(id)
            if (draft.bio !== undefined) profileEditor.current?.proposeBio(draft.bio)
            if (draft.image) {
              const bytes = Uint8Array.from(atob(draft.image), (c) => c.charCodeAt(0))
              choosePhoto(new File([bytes], 'liven-avatar.png', { type: 'image/png' }))
            }
            setMessage('Review the suggested changes, then save your profile.')
            document.getElementById('displayName')?.focus()
          }}
        />
      )}
      {externallyManaged && (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {profileExtension?.managedDescription}
        </p>
      )}
      <form
        id="heard-basic-profile"
        tabIndex={-1}
        onSubmit={onSubmit}
        className={
          showEditWorkspace ? 'workspace-form settings-profile-form' : 'workspace-form mt-8'
        }
        noValidate
      >
        <fieldset disabled={externallyManaged} className="space-y-6">
          <ProfileIdentitySection
            settings={showEditWorkspace}
            title="Name and photo"
            description="How you appear on your posts and in conversations."
            layout="split"
          >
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
              <div className="min-w-0 flex-1">
                <Field
                  label="Your name"
                  id="displayName"
                  value={displayName}
                  onChange={(value) => {
                    nameTyped.current = true
                    setDisplayName(value)
                    setIdentityDirty(true)
                  }}
                  autoComplete="name"
                />
              </div>
            </div>
            {editing && heard && (
              <FediverseHandle
                key={heard.userId}
                userId={heard.userId}
                visibility={isProfilePublic(heard.matrix)}
              />
            )}
          </ProfileIdentitySection>
          {heard && showEditWorkspace && (
            <ProfileEditor
              ref={profileEditor}
              heard={heard}
              onBusyChange={setProfileEditorBusy}
              onReadyChange={setProfileEditorReady}
            />
          )}
          <FormError message={error} />
          <PrimaryButton
            disabled={
              busy !== null ||
              !heard ||
              profileEditorBusy ||
              (showEditWorkspace && !profileEditorReady)
            }
          >
            {busy ?? (heard ? (editing ? 'Save profile' : 'Continue') : 'Connecting…')}
          </PrimaryButton>
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
        </fieldset>
      </form>
      {editing && heard && profileExtension ? (
        <profileExtension.OwnSettings heard={heard} onLinkedChange={setExternallyManaged} />
      ) : null}
    </Shell>
  )
}

function ProfileIdentitySection({
  settings,
  children,
  ...props
}: React.ComponentProps<typeof SettingsSection> & { settings: boolean }) {
  return settings ? <SettingsSection {...props}>{children}</SettingsSection> : <>{children}</>
}
