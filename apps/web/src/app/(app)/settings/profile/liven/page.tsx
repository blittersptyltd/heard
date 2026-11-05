'use client'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import {
  livenProfileProjectionSchema,
  type HeardClient,
  type AvatarCrop,
  type LivenProfileProjection,
} from '@heard/core'
import { SettingsShell } from '@/components/settings-shell'
import { LivenProfilePreview } from '@/components/liven-profile-preview'
import { ensureStarted } from '@/lib/client/heard'
import {
  applyLivenProfile,
  readLivenAvatarState,
  readPendingLivenApply,
} from '@/lib/client/liven-profile-apply'
import { loadSession } from '@/lib/client/session'

export default function LivenProfilePage() {
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [initialCrop, setInitialCrop] = useState<AvatarCrop | null>(null)
  const [profile, setProfile] = useState<LivenProfileProjection | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [saved, setSaved] = useState(false)
  const [linked, setLinked] = useState(false)
  const [intentId, setIntentId] = useState<string | null>(null)
  const [operationId] = useState(() => crypto.randomUUID())
  const [cancelled, setCancelled] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let url: string | null = null
    async function load() {
      try {
        const client = await ensureStarted()
        if (controller.signal.aborted) return
        if (!client) {
          window.location.href = '/login'
          return
        }
        setHeard(client)
        const params = new URLSearchParams(window.location.search)
        if (params.get('status') === 'cancelled') {
          setCancelled(true)
          return
        }
        const intent = z.uuid().parse(params.get('intent'))
        setIntentId(intent)
        const session = loadSession()
        if (!session) throw new Error('Not signed in')
        const headers = { Authorization: `Bearer ${session.accessToken}` }
        const endpoint = `/api/liven/profile-link/preview?intent=${encodeURIComponent(intent)}`
        const response = await fetch(endpoint, {
          headers,
          signal: controller.signal,
          cache: 'no-store',
        })
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
          throw new Error('Preview unavailable')
        const result = z
          .object({ projection: livenProfileProjectionSchema, linked: z.boolean().default(false) })
          .parse(await response.json())
        if (controller.signal.aborted) return
        const previousAvatar = await readLivenAvatarState(client)
        const source = result.projection.featuredImage
        if (
          previousAvatar &&
          source &&
          previousAvatar.intentId === intent &&
          previousAvatar.assetId === source.assetId &&
          previousAvatar.assetRevision === source.assetRevision
        ) {
          setInitialCrop(previousAvatar.crop)
        }
        const pending = readPendingLivenApply(client.userId, intent)
        if (
          pending &&
          pending.projectionId === result.projection.projectionId &&
          pending.contentHash === result.projection.contentHash
        )
          setInitialCrop(pending.crop)
        setProfile(result.projection)
        setLinked(result.linked)
        if (result.projection.featuredImage) {
          const image = await fetch(
            `${endpoint}&image=1&revision=${encodeURIComponent(result.projection.projectionId)}`,
            { headers, signal: controller.signal, cache: 'no-store' },
          )
          if (
            !image.ok ||
            image.headers.get('content-type') !== result.projection.featuredImage.mimeType
          )
            throw new Error('Image unavailable')
          const blob = await image.blob()
          if (controller.signal.aborted) return
          url = URL.createObjectURL(blob)
          setImageUrl(url)
        }
      } catch {
        if (!controller.signal.aborted)
          setError(
            'This preview is unavailable or has changed. Return to your profile and reconnect Liven.',
          )
      }
    }
    void load()
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [])
  return (
    <SettingsShell
      heard={heard}
      active="/settings/profile"
      title="Liven profile"
      intro="Review the profile you want to use on Heard."
    >
      <div className="workspace-form mt-8">
        {saved ? (
          <>
            <p role="status">Your Liven profile is now on Heard.</p>
            <a href="/settings/profile" className="inline-flex min-h-11 items-center underline">
              Back to your profile
            </a>
          </>
        ) : profile ? (
          <LivenProfilePreview
            key={profile.projectionId}
            profile={profile}
            imageUrl={imageUrl}
            initialCrop={initialCrop}
            error={error}
            busy={cancelling}
            onApply={
              heard && intentId
                ? async (crop) => {
                    const token = loadSession()?.accessToken
                    if (!token) throw new Error('Sign in again')
                    await applyLivenProfile(heard, token, intentId, operationId, profile, crop)
                    setSaved(true)
                  }
                : undefined
            }
            onCancel={() => {
              if (linked) {
                window.location.href = '/settings/profile'
                return
              }
              async function cancel() {
                setCancelling(true)
                try {
                  const token = loadSession()?.accessToken
                  const response = await fetch(
                    `/api/liven/profile-link/preview?intent=${encodeURIComponent(intentId ?? '')}`,
                    { method: 'DELETE', headers: { Authorization: `Bearer ${token ?? ''}` } },
                  )
                  if (!response.ok) throw new Error('Could not disconnect')
                  window.location.href = '/settings/profile'
                } catch {
                  setError('Could not cancel the link. Please try again.')
                  setCancelling(false)
                }
              }
              void cancel()
            }}
          />
        ) : (
          <>
            <p role={error ? 'alert' : 'status'}>
              {error ||
                (cancelled
                  ? 'Profile linking cancelled. Your Heard profile has not changed.'
                  : 'Loading your profile…')}
            </p>
            <a
              className="mt-4 inline-flex min-h-11 items-center underline"
              href="/settings/profile"
            >
              Back to your profile
            </a>
          </>
        )}
      </div>
    </SettingsShell>
  )
}
