'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import { watchDeviceRequests, type DeviceRequest, type HeardClient } from '@heard/core'
import { deviceApprovalSchema } from '../device-approval'

export type ApprovalRequest = DeviceRequest & { id?: string; expiresAt: number }
const ignored = new Map<string, number>()
const key = (heard: HeardClient, request: ApprovalRequest) =>
  `${heard.userId}:${heard.deviceId}:${request.deviceId}`

function ignoredUntil(heard: HeardClient, request: ApprovalRequest): number {
  const id = key(heard, request)
  try {
    const saved = Number(sessionStorage.getItem(`heard.approval.ignored:${id}`))
    return Math.max(ignored.get(id) ?? 0, Number.isFinite(saved) ? saved : 0)
  } catch {
    return ignored.get(id) ?? 0
  }
}

export async function approvalRequest(heard: HeardClient, method = 'GET', id?: string) {
  const response = await fetch(
    `/api/devices/approval${id ? `?id=${encodeURIComponent(id)}` : ''}`,
    {
      method,
      headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
      cache: 'no-store',
    },
  )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not reach your other devices.')
  return response.json()
}

/** Matrix provides immediate requests; persisted metadata recovers missed startup/offline events. */
export function useDeviceRequests(heard: HeardClient | null): {
  requests: ApprovalRequest[]
  dismiss: (request: ApprovalRequest) => Promise<void>
} {
  const [requests, setRequests] = useState<ApprovalRequest[]>([])
  useEffect(() => {
    if (!heard) return
    let active = true
    let refreshing = false
    const visible = (r: ApprovalRequest) =>
      r.expiresAt > Date.now() && r.ts > ignoredUntil(heard, r)
    const refresh = async () => {
      if (refreshing) return
      refreshing = true
      try {
        // Only a device holding the recovery secrets can grant them to another device.
        const ready = (await heard.recoveryStatus()).crossSigningReady
        if (!ready) {
          if (active) setRequests([])
          return
        }
        const data = z
          .object({ requests: z.array(deviceApprovalSchema) })
          .parse(await approvalRequest(heard))
        if (active)
          setRequests((old) =>
            [
              ...data.requests,
              ...old.filter(
                (r) => !r.id && !data.requests.some((item) => item.deviceId === r.deviceId),
              ),
            ].filter(visible),
          )
      } catch {
        if (active) setRequests((old) => old.filter(visible))
      } finally {
        refreshing = false
      }
    }
    const stop = watchDeviceRequests(heard.matrix, (r) => {
      void (async () => {
        try {
          if (!(await heard.recoveryStatus()).crossSigningReady || !active) return
          const request = { ...r, expiresAt: r.ts + 10 * 60_000 }
          if (visible(request))
            setRequests((old) =>
              old.some((item) => item.deviceId === r.deviceId && item.id)
                ? old
                : [request, ...old.filter((item) => item.deviceId !== r.deviceId)],
            )
          await refresh()
        } catch {
          /* The persisted request will be retried on the next refresh. */
        }
      })()
    })
    void refresh()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, 30_000)
    const expire = window.setInterval(
      () =>
        setRequests((old) => {
          const next = old.filter(visible)
          return next.length === old.length ? old : next
        }),
      1000,
    )
    const focus = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', focus)
    return () => {
      active = false
      stop()
      clearInterval(timer)
      clearInterval(expire)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [heard])
  return {
    requests,
    dismiss: async (request) => {
      if (!heard) return
      // Ignore is local immediately, including route changes; resolve on the account as well.
      ignored.set(key(heard, request), request.expiresAt)
      try {
        sessionStorage.setItem(
          `heard.approval.ignored:${key(heard, request)}`,
          String(request.expiresAt),
        )
      } catch {
        /* Memory still covers route changes. */
      }
      setRequests((old) => old.filter((r) => r.deviceId !== request.deviceId))
      try {
        if (request.id) await approvalRequest(heard, 'DELETE', request.id)
        else {
          const pending = z
            .object({ requests: z.array(deviceApprovalSchema) })
            .parse(await approvalRequest(heard))
          for (const item of pending.requests) {
            if (item.deviceId === request.deviceId && item.ts < request.expiresAt)
              await approvalRequest(heard, 'DELETE', item.id)
          }
        }
      } catch {
        /* Local dismissal persists across reload; expired requests cannot grant keys. */
      }
    },
  }
}
