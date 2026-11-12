import { createAvatarCrop, livenProfileProjectionSchema, type HeardClient } from '@heard/core'
import { z } from 'zod'
import {
  applyLivenProfile,
  readPendingLivenApply,
  readLivenAvatarState,
} from './liven-profile-apply'
import { loadSession } from './session'

const watchers = new WeakMap<HeardClient, { count: number; stop: () => void }>()
const previewSchema = z.object({
  intentId: z.uuid(),
  targetUserId: z.string(),
  linked: z.boolean(),
  ongoingUpdates: z.boolean().default(false),
  projection: livenProfileProjectionSchema,
})
/** Uses the signed-in browser's existing Matrix session; no Matrix credentials go to Liven. */
export function watchLivenProfileSync(heard: HeardClient) {
  const existing = watchers.get(heard)
  if (existing) {
    existing.count++
    return () => release()
  }
  let stopped = false,
    running = false
  const joined = new Set<string>()
  const joinProfiles = async () => {
    if (stopped || document.visibilityState !== 'visible') return
    const token = loadSession()?.accessToken
    if (!token) return
    try {
      const response = await fetch('/api/liven/profile-link/agent?joining=1', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      })
      if (!response.ok) return
      const { targets } = z
        .object({ targets: z.array(z.string().regex(/^@[^:]+:.+$/)).max(50) })
        .parse(await response.json())
      for (const target of targets) {
        if (stopped) return
        if (joined.has(target)) continue
        try {
          await heard.matrix.joinRoom(`#u.${target.slice(1)}`)
          joined.add(target)
        } catch {
          /* The connector may not have invited the manager yet. */
        }
      }
    } catch {
      /* Retry after the connector has prepared its profile room. */
    }
  }
  const run = async () => {
    if (stopped || running || document.visibilityState !== 'visible') return
    running = true
    try {
      const token = loadSession()?.accessToken
      if (!token) return
      const headers = { Authorization: `Bearer ${token}` }
      const stateResponse = await fetch('/api/liven/profile-link', { headers, cache: 'no-store' })
      if (!stateResponse.ok) return
      const state = z
        .object({
          enabled: z.boolean(),
          active: z.object({ intentId: z.uuid() }).nullable().optional(),
        })
        .parse(await stateResponse.json())
      if (!state.enabled || !state.active) return
      const response = await fetch(
        `/api/liven/profile-link/preview?intent=${encodeURIComponent(state.active.intentId)}`,
        { headers, cache: 'no-store' },
      )
      if (!response.ok) return
      const preview = previewSchema.parse(await response.json())
      if (!preview.linked || !preview.ongoingUpdates || preview.targetUserId !== heard.userId)
        return
      const key = `heard.liven.synced:${heard.userId}:${preview.intentId}`
      if (localStorage.getItem(key) === preview.projection.contentHash) return
      const pending = readPendingLivenApply(heard.userId, preview.intentId)
      if (pending && pending.contentHash !== preview.projection.contentHash) return
      const source = preview.projection.featuredImage,
        saved = await readLivenAvatarState(heard)
      const crop = source
        ? saved?.intentId === preview.intentId &&
          saved.assetId === source.assetId &&
          saved.assetRevision === source.assetRevision
          ? saved.crop
          : createAvatarCrop(source.width, source.height)
        : null
      if (stopped) return
      await applyLivenProfile(
        heard,
        token,
        preview.intentId,
        pending?.operationId ?? crypto.randomUUID(),
        preview.projection,
        crop,
      )
      localStorage.setItem(key, preview.projection.contentHash)
    } catch {
      /* Transient errors retry on the next visible tick; existing profile remains recoverable. */
    } finally {
      running = false
    }
  }
  const tick = () => {
    if (navigator.locks)
      void navigator.locks.request(
        `heard-liven-sync:${heard.userId}`,
        { ifAvailable: true },
        (lock) => (lock ? run() : undefined),
      )
    else void run()
  }
  const timer = setInterval(tick, 60000)
  const joinTimer = setInterval(() => void joinProfiles(), 10000)
  document.addEventListener('visibilitychange', tick)
  watchers.set(heard, {
    count: 1,
    stop: () => {
      stopped = true
      clearInterval(timer)
      clearInterval(joinTimer)
      document.removeEventListener('visibilitychange', tick)
    },
  })
  tick()
  void joinProfiles()
  function release() {
    const watcher = watchers.get(heard)
    if (watcher && --watcher.count === 0) {
      watcher.stop()
      watchers.delete(heard)
    }
  }
  return release
}
