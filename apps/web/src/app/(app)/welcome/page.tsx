'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { hasChosenName, loadOwnProfile, rememberOwnProfile } from '@/lib/client/profile'
import { AuthShell, Field, FormError, PrimaryButton } from '@/components/auth-form'
import { prepareAvatar } from '@/lib/client/images'

export default function WelcomePage() {
  const router = useRouter()
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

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
        if (hasChosenName(profile)) setDisplayName(profile.displayName ?? '')
      })
      .catch(() => setError('Could not connect. Try again shortly.'))
    return () => {
      cancelled = true
    }
  }, [router])

  useEffect(() => {
    if (!photo) return
    const url = URL.createObjectURL(photo)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- object URL lifecycle
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault()
    setError(null)
    const name = displayName.trim()
    if (name.length < 1 || name.length > 64) {
      setError('Enter a name between 1 and 64 characters.')
      return
    }
    if (!heard) return
    setBusy('Saving…')
    try {
      await heard.ensureProfileRoom(name)
      await heard.setDisplayName(name)
      let avatarUrl: string | null = null
      if (photo) {
        if (photo.size > 8 * 1024 * 1024) {
          setError('Photo must be under 8 MB.')
          return
        }
        const prepared = await prepareAvatar(photo)
        avatarUrl = await heard.setAvatar(prepared.blob, prepared.mimetype)
      }
      rememberOwnProfile({ userId: heard.userId, displayName: name, avatarUrl })
      router.replace('/home')
    } catch {
      setError('Could not save your profile. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <AuthShell title="Welcome to heard" intro="This is how family and friends will see you.">
      <form onSubmit={onSubmit} className="mt-8 space-y-6" noValidate>
        <div className="flex items-center gap-4">
          <label
            htmlFor="photo"
            className="flex h-20 w-20 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-gray-300 bg-gray-100 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
          >
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
              <img src={preview} alt="" className="h-full w-full object-cover" />
            ) : (
              'Add photo'
            )}
          </label>
          <input
            id="photo"
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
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
      </form>
    </AuthShell>
  )
}
