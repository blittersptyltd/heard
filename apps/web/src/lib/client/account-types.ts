'use client'
import { localAccountTypes, watchAccountTypes } from './profile-account'

import { useEffect, useSyncExternalStore } from 'react'
import { isAgentUserId, localpart, serverName, type HeardClient } from '@heard/core'
import { readAccountType, type DeclaredAccountType } from '@/lib/account-type'

const empty = new Map<string, DeclaredAccountType | undefined>()
const blank = () => empty
const idle = () => () => {}

// One index per Matrix client. Profile rooms in sync take precedence over
// public lookups. Never send encrypted post authors to the public endpoint.
function storeFor(heard: HeardClient) {
  let values = empty
  let joined = empty
  const extra = new Map<string, { kind?: DeclaredAccountType; until: number }>()
  const pending = new Set<string>()
  const listeners = new Set<() => void>()
  let stop: (() => void) | undefined
  function publish() {
    values = new Map(joined)
    for (const [id, entry] of extra)
      if (!joined.has(id) && entry.kind && entry.until > Date.now()) values.set(id, entry.kind)
    for (const listener of listeners) listener()
  }
  function read() {
    joined = localAccountTypes(heard.matrix)
    publish()
  }
  return {
    snapshot: () => values,
    async lookup(user: string) {
      if (
        !user.startsWith('@') ||
        isAgentUserId(user) ||
        serverName(user) !== serverName(heard.userId) ||
        joined.has(user) ||
        pending.has(user) ||
        (extra.get(user)?.until ?? 0) > Date.now()
      )
        return
      pending.add(user)
      try {
        const response = await fetch(
          '/api/public-profile?type=1&username=' + encodeURIComponent(localpart(user)),
        )
        if (!response.ok) return
        const kind = readAccountType((await response.json()).accountType)
        if (extra.size >= 256) extra.delete(extra.keys().next().value!)
        extra.set(user, { kind, until: Date.now() + 300_000 })
        if (values.get(user) !== kind && listeners.size) publish()
      } catch {
        // An unavailable disclosure leaves the author visible.
      } finally {
        pending.delete(user)
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (!stop) {
        stop = watchAccountTypes(heard.matrix, read)
        read()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          stop?.()
          stop = undefined
          values = joined = empty
        }
      }
    },
  }
}
const stores = new WeakMap<HeardClient, ReturnType<typeof storeFor>>()
export function useLocalAccountTypes(heard: HeardClient | null, publicAuthor?: string) {
  let store = heard && stores.get(heard)
  if (heard && !store) {
    store = storeFor(heard)
    stores.set(heard, store)
  }
  const values = useSyncExternalStore(store?.subscribe ?? idle, store?.snapshot ?? blank, blank)
  useEffect(() => {
    if (publicAuthor) void store?.lookup(publicAuthor)
  }, [store, publicAuthor])
  return values
}
