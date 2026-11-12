'use client'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  createAvatarCrop,
  livenProfileProjectionSchema,
  avatarCropSchema,
  type HeardClient,
  type AvatarCrop,
  type LivenProfileProjection,
} from '@heard/core'
import { SettingsShell } from '@/components/settings-shell'
import { LivenProfileLoading } from '@/components/liven-profile-loading'
import { LivenProfilePreview } from '@/components/liven-profile-preview'
import { ensureStarted } from '@/lib/client/heard'
import {
  applyLivenProfile,
  applyManagedLivenProfile,
  readLivenAvatarState,
  readPendingLivenApply,
  readPendingManagedLivenApply,
} from '@/lib/client/liven-profile-apply'
import { loadSession } from '@/lib/client/session'

export default function LivenProfilePage() {
  const [automaticFailure, setAutomaticFailure] = useState<string | null>(null)
  const [autoApply, setAutoApply] = useState(false)
  const [returnPath, setReturnPath] = useState('/settings/profile')
  const automaticStarted = useRef(false)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [initialCrop, setInitialCrop] = useState<AvatarCrop | null>(null)
  const [profile, setProfile] = useState<LivenProfileProjection | null>(null)
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [saved, setSaved] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const [linked, setLinked] = useState(false)
  const [intentId, setIntentId] = useState<string | null>(null)
  const [operationId] = useState(() => crypto.randomUUID())
  const [cancelled, setCancelled] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    let url: string | null = null
    async function load() {
      try {
        const selectedSource = new URLSearchParams(window.location.search).get('sourceProfileId')
        if (selectedSource !== null) {
          const id = z.uuid().parse(selectedSource)
          window.location.href = `/settings/profile/liven/connect?sourceProfileId=${encodeURIComponent(id)}`
          return
        }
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
          .object({
            autoApply: z.boolean().default(false),
            returnPath: z.string().optional(),
            initialCrop: avatarCropSchema.nullable().optional(),
            targetUserId: z.string(),
            projection: livenProfileProjectionSchema,
            linked: z.boolean().default(false),
          })
          .parse(await response.json())
        if (controller.signal.aborted) return
        setTarget(result.targetUserId)
        setAutoApply(result.autoApply)
        if (
          result.returnPath === '/settings/profile' ||
          result.returnPath === '/messages' ||
          result.returnPath?.startsWith('/messages/')
        )
          setReturnPath(result.returnPath)
        if (result.initialCrop) setInitialCrop(result.initialCrop)
        const previousAvatar =
          result.targetUserId === client.userId ? await readLivenAvatarState(client) : null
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
        const pending =
          result.targetUserId === client.userId
            ? readPendingLivenApply(client.userId, intent)
            : readPendingManagedLivenApply(client.userId, result.targetUserId, intent)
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
  useEffect(() => {
    if (!autoApply || !heard || !profile || !intentId || !target || automaticStarted.current) return
    automaticStarted.current = true
    async function applyAutomatically() {
      try {
        const token = loadSession()?.accessToken
        if (!token) throw new Error('Sign in again')
        const crop =
          initialCrop ??
          (profile!.featuredImage
            ? createAvatarCrop(profile!.featuredImage.width, profile!.featuredImage.height)
            : null)
        if (target !== heard!.userId)
          await applyManagedLivenProfile(heard!, target!, token, {
            intentId: intentId!,
            operationId,
            projectionId: profile!.projectionId,
            contentHash: profile!.contentHash,
            crop,
          })
        else await applyLivenProfile(heard!, token, intentId!, operationId, profile!, crop)
        window.location.href = returnPath
      } catch {
        setAutomaticFailure(
          'Could not finish updating the profile. Retry below to continue the same update.',
        )
        setAutoApply(false)
      }
    }
    void applyAutomatically()
  }, [autoApply, heard, profile, intentId, target, initialCrop, operationId, returnPath])
  return (
    <SettingsShell
      heard={heard}
      active="/settings/profile"
      title="Liven profile"
      intro={
        autoApply
          ? 'Connecting your Liven profile to Heard.'
          : target && target !== heard?.userId
            ? `Review the profile for ${target}.`
            : 'Review the profile you want to use on Heard.'
      }
    >
      <div className="workspace-form mt-8">
        {automaticFailure ? <p role="alert">{automaticFailure}</p> : null}
        {autoApply ? (
          <LivenProfileLoading label="Updating your Heard profile…" />
        ) : saved ? (
          <>
            <p role="status">Your Liven profile is now on Heard.</p>
            <a href={returnPath} className="inline-flex min-h-11 items-center underline">
              Back to your profile
            </a>
          </>
        ) : profile ? (
          <LivenProfilePreview
            key={profile.projectionId}
            profile={profile}
            imageUrl={imageUrl}
            initialCrop={initialCrop}
            linked={linked}
            error={error}
            busy={cancelling}
            onApply={
              heard && intentId
                ? async (crop) => {
                    const token = loadSession()?.accessToken
                    if (!token) throw new Error('Sign in again')
                    if (target && target !== heard.userId) {
                      await applyManagedLivenProfile(heard, target, token, {
                        intentId,
                        operationId,
                        projectionId: profile.projectionId,
                        contentHash: profile.contentHash,
                        crop,
                      })
                    } else
                      await applyLivenProfile(heard, token, intentId, operationId, profile, crop)
                    setSaved(true)
                    window.location.href = returnPath
                  }
                : undefined
            }
            onCancel={() => {
              if (linked) {
                window.location.href = returnPath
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
                  window.location.href = returnPath
                } catch {
                  setError('Could not cancel the link. Please try again.')
                  setCancelling(false)
                }
              }
              void cancel()
            }}
          />
        ) : !error && !cancelled ? (
          <LivenProfileLoading label="Loading your Liven profile…" />
        ) : (
          <>
            <p role={error ? 'alert' : 'status'}>
              {error ||
                (cancelled
                  ? 'Profile linking cancelled. Your Heard profile has not changed.'
                  : 'Loading your profile…')}
            </p>
            <a className="mt-4 inline-flex min-h-11 items-center underline" href={returnPath}>
              Back to your profile
            </a>
          </>
        )}
      </div>
    </SettingsShell>
  )
}
