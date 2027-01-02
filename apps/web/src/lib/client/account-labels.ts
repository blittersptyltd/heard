'use client'
import { useSyncExternalStore } from 'react'
import type { HeardClient } from '@heard/core'
import type { AccountLabel } from '@/lib/account-label'
import { operatorHeaders } from './operator-api'

type Index = ReadonlyMap<string, AccountLabel>
const empty: Index = new Map()
const blank = () => empty
const idle = () => () => {}

// One index and refresh timer per signed-in client. Do not persist it across sign-outs.
function storeFor(heard: HeardClient) {
  let value = empty
  const listeners = new Set<() => void>()
  let stop: (() => void) | undefined
  function listen() {
    let active = true,
      pending = false
    async function refresh() {
      if (pending || document.hidden || !heard.matrix.getAccessToken?.()) return
      pending = true
      try {
        const response = await fetch('/api/account-labels', {
          headers: operatorHeaders(heard),
          cache: 'no-store',
        })
        if (!response.ok) return
        const rows: { actor: string; kind: AccountLabel }[] = await response.json()
        if (!active || !Array.isArray(rows)) return
        const next = new Map(rows.map((row) => [row.actor, row.kind]))
        if (value.size === next.size && rows.every((row) => value.get(row.actor) === row.kind))
          return
        value = next
        listeners.forEach((fn) => fn())
      } catch {
        // Keep the previous decisions during a transient failure.
      } finally {
        pending = false
      }
    }
    void refresh()
    const interval = setInterval(refresh, 60000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      clearInterval(interval)
      document.removeEventListener('visibilitychange', refresh)
    }
  }
  return {
    snapshot: () => value,
    subscribe(fn: () => void) {
      listeners.add(fn)
      stop ??= listen()
      return () => {
        listeners.delete(fn)
        if (!listeners.size) {
          stop?.()
          stop = undefined
        }
      }
    },
  }
}
const stores = new WeakMap<HeardClient, ReturnType<typeof storeFor>>()
export function useServerLabels(heard?: HeardClient | null) {
  let store = heard ? stores.get(heard) : undefined
  if (heard && !store) {
    store = storeFor(heard)
    stores.set(heard, store)
  }
  return useSyncExternalStore(store?.subscribe ?? idle, store?.snapshot ?? blank, blank)
}
