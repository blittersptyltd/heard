'use client'

import { useCallback, useSyncExternalStore } from 'react'
import { agentIdentityLinks, type HeardClient } from '@heard/core'
import type { HarnessDirectory } from '../harness-identity'
import { agentsApi } from './agents-api'
export type { HarnessDirectory } from '../harness-identity'

function directoryStore(heard: HeardClient) {
  let value: HarnessDirectory | undefined
  let pending = false
  let interval: ReturnType<typeof setInterval>
  const listeners = new Set<() => void>()
  async function refresh() {
    if (pending) return
    pending = true
    try {
      const next = await agentsApi.harnessDirectory(heard)
      if (JSON.stringify(next) !== JSON.stringify(value)) {
        value = next
        for (const listener of listeners) listener()
      }
    } catch {
      // A temporary directory outage must not interrupt either chat.
    } finally {
      pending = false
    }
  }
  return {
    read: () => value,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        void refresh()
        interval = setInterval(refresh, 60_000)
        window.addEventListener('focus', refresh)
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          clearInterval(interval)
          window.removeEventListener('focus', refresh)
        }
      }
    },
  }
}
const stores = new WeakMap<HeardClient, ReturnType<typeof directoryStore>>()
const empty = () => undefined
export function useHarnessDirectory(heard: HeardClient | null) {
  if (heard && !stores.has(heard)) stores.set(heard, directoryStore(heard))
  const store = heard ? stores.get(heard) : undefined
  const subscribe = useCallback((fn: () => void) => store?.subscribe(fn) ?? empty, [store])
  return useSyncExternalStore(subscribe, store?.read ?? empty, empty)
}
export function resolvedIdentityLinks(heard: HeardClient, reports?: HarnessDirectory) {
  const reported = new Set(reports?.reportedIds)
  return [
    ...(reports?.links ?? []),
    ...agentIdentityLinks(heard.matrix).filter(
      (link) => !reported.has(link.directUserId) && !reported.has(link.socialUserId),
    ),
  ]
}
