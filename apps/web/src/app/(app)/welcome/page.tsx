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
import { Field, FormError, PrimaryButton } from '@/components/auth-form'
import { useMediaUrl } from '@/lib/client/media'
import { saveWelcomeProfile, WelcomeProfileError } from '@/lib/client/welcome-profile'

import { WelcomeFrame, WelcomeExtras } from '@/components/welcome-steps'
import {
  launchProgress,
  welcomeProgress,
  rememberStep,
  resumeStep,
  standalone,
  type WelcomeStep,
} from '@/lib/client/welcome-steps'

export default function WelcomePage() {
  const router = useRouter()
  const pathname = usePathname()
  const editing = pathname === '/settings/profile'
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [externallyManaged, setExternallyManaged] = useState(false)
  const [displayName, setDisplayName] = useState('')
  const [existingAvatarUrl, setExistingAvatarUrl] = useState<string | null>(null)
  const [step, setStep] = useState<WelcomeStep>('profile')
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
        const [profile, progress] = await Promise.all([
          loadOwnProfile(client, { fresh: true }),
          editing ? welcomeProgress(client) : launchProgress(client),
        ])
        if (cancelled) return
        setHeard(client)
        setExistingAvatarUrl(profile.avatarUrl)
        if (!editing && profile.displayName && !nameTyped.current && !previewUrl.current) {
          setStep(resumeStep(progress, standalone()))
        }
        setProfileLoaded(true)
        if ((hasChosenName(profile) || progress) && !nameTyped.current)
          setDisplayName(profile.displayName ?? '')
      })
      .catch(() => setError('Could not connect. Try again shortly.'))
    return () => {
      cancelled = true
    }
  }, [router, editing])

  async function go(next: WelcomeStep | 'done') {
    if (!heard) return
    setBusy('Saving…')
    await rememberStep(heard, next)
    setBusy(null)
    if (next === 'done') router.replace('/home')
    else setStep(next)
  }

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
    if (!heard || busy) return
    setBusy('Saving…')
    try {
      if (editing && !(await profileEditor.current?.save())) return
      const saved =
        identityDirty || !editing
          ? await saveWelcomeProfile(heard, {
              displayName,
              photo,
              existingAvatarUrl,
            })
          : null
      if (saved) {
        setExistingAvatarUrl(saved.avatarUrl)
        setPhoto(null)
        setIdentityDirty(false)
        if (previewUrl.current) URL.revokeObjectURL(previewUrl.current)
        previewUrl.current = null
        setPreview(null)
      }
      if (editing) {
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
        await go(standalone() ? 'notifications' : 'install')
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

  if (!editing && heard && step !== 'profile')
    return <WelcomeExtras heard={heard} step={step} saving={!!busy} go={go} />
  const Shell = editing ? SettingsShell : WelcomeFrame
  return (
    <Shell
      step="profile"
      heard={heard}
      active="/settings/profile"
      title="Profile"
      intro={editing ? 'This is how family and friends will see you.' : undefined}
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
        className={editing ? 'workspace-form settings-profile-form' : 'workspace-form'}
        noValidate
      >
        <fieldset disabled={externallyManaged || !!busy} className="space-y-6">
          <ProfileIdentitySection
            settings={editing}
            title="Name and photo"
            description="How you appear on your posts and in conversations."
            layout="split"
          >
            <div className="flex items-center gap-4 has-[input[type=file]:focus-visible]:outline-2">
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
          {heard && editing && (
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
              busy !== null || !heard || profileEditorBusy || (editing && !profileEditorReady)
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
