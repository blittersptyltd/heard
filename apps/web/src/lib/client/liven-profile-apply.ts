import {
  loadProfileDetails,
  saveProfileDetails,
  type AvatarCrop,
  type HeardClient,
  type LivenProfileProjection,
} from '@heard/core'
import { z } from 'zod'
import { avatarCropSchema, livenProfileProjectionSchema } from '@heard/core'
import { rememberOwnProfile } from './profile'

const pendingApplySchema = z.object({
  operationId: z.uuid(),
  projectionId: z.string(),
  contentHash: z.string(),
  crop: avatarCropSchema.nullable(),
})
const pendingKey = (userId: string, intentId: string) => `heard.liven.apply:${userId}:${intentId}`
export function readPendingLivenApply(userId: string, intentId: string) {
  try {
    const value = localStorage.getItem(pendingKey(userId, intentId))
    const parsed = pendingApplySchema.safeParse(value ? JSON.parse(value) : null)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const AVATAR_STATE = 'au.heard.liven-avatar'
const avatarStateSchema = z.object({
  intentId: z.uuid(),
  assetId: z.string(),
  assetRevision: z.string(),
  crop: avatarCropSchema,
  avatarUrl: z.string().startsWith('mxc://'),
})

/** Only approved image identity and crop geometry; no biography or OAuth credentials. */
export async function readLivenAvatarState(heard: HeardClient) {
  const state = await heard.matrix.getAccountDataFromServer(AVATAR_STATE as never)
  const parsed = avatarStateSchema.safeParse(state)
  return parsed.success ? parsed.data : null
}

const responseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('complete') }),
  z.object({
    status: z.literal('authorized'),
    operationId: z.uuid(),
    attemptId: z.uuid(),
    expiresAt: z.iso.datetime(),
    projection: livenProfileProjectionSchema,
    avatar: z.object({ base64: z.string(), mimeType: z.literal('image/png') }).nullable(),
  }),
])
export async function applyLivenProfile(
  heard: HeardClient,
  token: string,
  intentId: string,
  operationId: string,
  profile: LivenProfileProjection,
  crop: AvatarCrop | null,
  fetcher: typeof fetch = fetch,
) {
  const pending = readPendingLivenApply(heard.userId, intentId)
  if (pending) {
    if (
      pending.projectionId !== profile.projectionId ||
      pending.contentHash !== profile.contentHash ||
      (pending.crop === null
        ? crop !== null
        : crop === null ||
          !(['x', 'y', 'width', 'height'] as const).every(
            (key) => Math.abs(pending.crop![key] - crop![key]) < 1e-9,
          ))
    )
      throw new Error('Retry the pending preview before changing the profile or crop')
    operationId = pending.operationId
    crop = pending.crop
  }
  const journalKey = pendingKey(heard.userId, intentId)
  localStorage.setItem(
    journalKey,
    JSON.stringify({
      operationId,
      projectionId: profile.projectionId,
      contentHash: profile.contentHash,
      crop,
    }),
  )
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const room = await heard.ensureProfileRoom()
  const before = await heard.matrix.getProfileInfo(heard.userId)
  const avatarState = await readLivenAvatarState(heard)
  const details = await loadProfileDetails(heard.matrix, room, { fresh: true })
  let attemptId: string | null = null
  let authorized = false
  let complete = false
  try {
    const response = await fetcher('/api/liven/profile-link/apply', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        intentId,
        operationId,
        projectionId: profile.projectionId,
        contentHash: profile.contentHash,
        crop,
      }),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not authorize profile update')
    const result = responseSchema.parse(await response.json())
    if (result.status === 'complete') {
      localStorage.setItem(`heard.liven.synced:${heard.userId}:${intentId}`, profile.contentHash)
      localStorage.removeItem(journalKey)
      return
    }
    authorized = true
    attemptId = result.attemptId
    if (
      result.operationId !== operationId ||
      result.projection.contentHash !== profile.contentHash ||
      result.projection.projectionId !== profile.projectionId
    )
      throw new Error('Profile changed')
    const current = await heard.matrix.getProfileInfo(heard.userId)
    const currentDetails = await loadProfileDetails(heard.matrix, room, { fresh: true })
    if (
      current.displayname !== before.displayname ||
      current.avatar_url !== before.avatar_url ||
      JSON.stringify(currentDetails) !== JSON.stringify(details)
    )
      throw new Error('Profile changed in another window; reopen the preview')
    const checkExpiry = () => {
      if (Date.parse(result.expiresAt) <= Date.now())
        throw new Error('Profile authorization expired; retry to continue')
    }
    checkExpiry()
    const source = profile.featuredImage
    const reuseAvatar = !!(
      source &&
      crop &&
      avatarState &&
      avatarState.intentId === intentId &&
      avatarState.assetId === source.assetId &&
      avatarState.assetRevision === source.assetRevision &&
      before.avatar_url === avatarState.avatarUrl &&
      (['x', 'y', 'width', 'height'] as const).every(
        (key) => Math.abs(crop[key] - avatarState.crop[key]) < 1e-9,
      )
    )
    let avatarUrl = reuseAvatar ? avatarState!.avatarUrl : ''
    if (result.avatar && !reuseAvatar) {
      const bytes = Uint8Array.from(atob(result.avatar.base64), (char) => char.charCodeAt(0))
      const uploaded = await heard.matrix.uploadContent(new Blob([bytes], { type: 'image/png' }), {
        type: 'image/png',
      })
      avatarUrl = uploaded.content_uri
    }
    checkExpiry()
    await heard.setDisplayName(profile.displayName)
    checkExpiry()
    await heard.matrix.setAvatarUrl(avatarUrl)
    checkExpiry()
    await heard.matrix.sendStateEvent(
      room,
      'm.room.avatar' as never,
      { url: avatarUrl } as never,
      '',
    )
    checkExpiry()
    await saveProfileDetails(heard.matrix, room, { ...details, bio: profile.description }, false)
    const saved = await heard.matrix.getProfileInfo(heard.userId)
    const savedDetails = await loadProfileDetails(heard.matrix, room, { fresh: true })
    if (
      saved.displayname !== profile.displayName ||
      (saved.avatar_url ?? '') !== avatarUrl ||
      savedDetails.bio !== profile.description
    )
      throw new Error('Profile changes could not be verified')
    if (source && crop && avatarUrl) {
      await heard.matrix.setAccountData(
        AVATAR_STATE as never,
        {
          intentId,
          assetId: source.assetId,
          assetRevision: source.assetRevision,
          crop,
          avatarUrl,
        } as never,
      )
    } else {
      await heard.matrix.setAccountData(AVATAR_STATE as never, {} as never)
    }
    const receipt = await fetcher('/api/liven/profile-link/apply', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ operationId, success: true, attemptId }),
    })
    if (!receipt.ok)
      throw new Error('Profile saved, but completion could not be recorded; retry to reconcile')
    complete = true
    localStorage.setItem(`heard.liven.synced:${heard.userId}:${intentId}`, profile.contentHash)
    localStorage.removeItem(journalKey)
    rememberOwnProfile({
      userId: heard.userId,
      displayName: saved.displayname,
      avatarUrl: avatarUrl || null,
    })
  } catch (error) {
    if (authorized && !complete) {
      try {
        await fetcher('/api/liven/profile-link/apply', {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ operationId, success: false, attemptId }),
        })
      } catch {
        /* Keep operation pending for reconciliation. */
      }
    }
    throw error
  }
}

const managedPendingSchema = z.object({
  request: z.object({
    intentId: z.uuid(),
    operationId: z.uuid(),
    projectionId: z.string(),
    contentHash: z.string(),
    crop: avatarCropSchema.nullable(),
    baseline: z.object({ displayname: z.string(), avatar_url: z.string() }),
  }),
})

export function readPendingManagedLivenApply(userId: string, target: string, intentId: string) {
  try {
    const saved = localStorage.getItem(`heard.liven.agent-apply:${userId}:${target}:${intentId}`)
    return saved ? managedPendingSchema.parse(JSON.parse(saved)).request : null
  } catch {
    return null
  }
}

/** Manager submits an immutable preview; the existing connector owns all target writes. */
export async function applyManagedLivenProfile(
  heard: HeardClient,
  target: string,
  token: string,
  input: {
    intentId: string
    operationId: string
    projectionId: string
    contentHash: string
    crop: AvatarCrop | null
  },
) {
  const key = `heard.liven.agent-apply:${heard.userId}:${target}:${input.intentId}`
  const saved = localStorage.getItem(key)
  let request
  if (saved) {
    request = managedPendingSchema.parse(JSON.parse(saved)).request
    if (
      request.projectionId !== input.projectionId ||
      request.contentHash !== input.contentHash ||
      JSON.stringify(request.crop) !== JSON.stringify(input.crop)
    )
      throw new Error('Retry the pending profile before changing the preview')
  } else {
    const current = await heard.matrix.getProfileInfo(target)
    request = {
      ...input,
      baseline: { displayname: current.displayname ?? '', avatar_url: current.avatar_url ?? '' },
    }
    localStorage.setItem(key, JSON.stringify({ request }))
  }
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  const response = await fetch('/api/liven/profile-link/agent', {
    method: 'POST',
    headers,
    body: JSON.stringify(request),
  })
  if (!response.ok) throw new Error('Could not queue profile update; reopen the preview or retry')
  for (let i = 0; i < 90; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const result = await fetch(
      `/api/liven/profile-link/agent?operation=${encodeURIComponent(request.operationId)}`,
      { headers, cache: 'no-store' },
    )
    if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not check the update; retry to reconcile')
    const status = z
      .object({ status: z.enum(['queued', 'processing', 'failed', 'complete']) })
      .parse(await result.json()).status
    if (status === 'processing') {
      try {
        await heard.matrix.joinRoom(`#u.${target.slice(1)}`)
      } catch {
        /* The connector may still be preparing the room invitation. */
      }
    }
    if (status === 'complete') {
      await heard.matrix.joinRoom(`#u.${target.slice(1)}`)
      localStorage.removeItem(key)
      return
    }
    if (status === 'failed')
      throw new Error(
        'The connector could not complete the update. Retry this preview to reconcile any saved changes.',
      )
  }
  throw new Error('Still waiting for the connector. Retry this preview to check the same update.')
}
