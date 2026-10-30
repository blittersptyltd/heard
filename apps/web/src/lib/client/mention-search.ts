'use client'

import { useEffect, useMemo, useState } from 'react'
import { localpart, memberDisplayName, type HeardClient } from '@heard/core'
import { searchAi } from '@/lib/client/ai-directory'

export interface MentionOption {
  userId: string
  name: string
  avatarUrl: string | null
}

export type MentionSearchStatus = 'idle' | 'searching' | 'done' | 'failed'

/** Short pause so fast typing does not send a request per keystroke. */
export const MENTION_DEBOUNCE_MS = 120
/** Recent server answers are reused for this long. */
export const MENTION_CACHE_TTL_MS = 60_000
export const MENTION_LIMIT = 8

/** Handle or any word of the display name contains the query (case-insensitive). */
export function matchesMention(option: MentionOption, query: string): boolean {
  const q = query.toLowerCase()
  return localpart(option.userId).toLowerCase().includes(q) || option.name.toLowerCase().includes(q)
}

function rank(option: MentionOption, query: string): number {
  const q = query.toLowerCase()
  const handle = localpart(option.userId).toLowerCase()
  const words = option.name.toLowerCase().split(/\s+/)
  if (handle.startsWith(q) || words.some((word) => word.startsWith(q))) return 0
  return 1
}

/** First occurrence wins; never suggests yourself. */
export function mergeMentionOptions(self: string, ...lists: MentionOption[][]): MentionOption[] {
  const byId = new Map<string, MentionOption>()
  for (const list of lists)
    for (const option of list)
      if (option.userId !== self && !byId.has(option.userId)) byId.set(option.userId, option)
  return [...byId.values()].slice(0, MENTION_LIMIT)
}

/**
 * People this device already knows: joined members of rooms you are in (connections,
 * groups, DMs). They are also what the server's user directory returns for shared rooms,
 * so showing them first changes speed, not who can be tagged.
 */
export function localMentionCandidates(
  heard: Pick<HeardClient, 'matrix' | 'userId'>,
  query: string,
): MentionOption[] {
  const byId = new Map<string, MentionOption>()
  for (const room of heard.matrix.getRooms()) {
    if (room.getMyMembership() !== 'join') continue
    for (const member of room.getJoinedMembers()) {
      if (member.userId === heard.userId || byId.has(member.userId)) continue
      const option = {
        userId: member.userId,
        name: memberDisplayName(member) || localpart(member.userId),
        avatarUrl: member.getMxcAvatarUrl() ?? null,
      }
      if (matchesMention(option, query)) byId.set(member.userId, option)
    }
  }
  return [...byId.values()]
    .sort((a, b) => rank(a, query) - rank(b, query) || a.name.localeCompare(b.name))
    .slice(0, MENTION_LIMIT)
}

/** Recent answers by query. A cached shorter prefix also answers a longer query, filtered. */
export class MentionCache {
  private entries = new Map<string, { at: number; options: MentionOption[] }>()
  constructor(private now: () => number = Date.now) {}

  get(query: string): MentionOption[] | null {
    const key = query.toLowerCase()
    const hit = this.entries.get(key)
    if (!hit) return null
    if (this.now() - hit.at >= MENTION_CACHE_TTL_MS) {
      this.entries.delete(key)
      return null
    }
    return hit.options
  }

  /** Best instant guess for a longer query: the longest fresh cached prefix, filtered. */
  prefix(query: string): MentionOption[] {
    for (let length = query.length - 1; length > 0; length--) {
      const hit = this.get(query.slice(0, length))
      if (hit) return hit.filter((option) => matchesMention(option, query))
    }
    return []
  }

  set(query: string, options: MentionOption[]): void {
    this.entries.set(query.toLowerCase(), { at: this.now(), options })
    if (this.entries.size > 100) this.entries.delete(this.entries.keys().next().value!)
  }
}

export interface MentionSearchDeps {
  people: (query: string, signal: AbortSignal) => Promise<MentionOption[]>
  ai: (query: string, signal: AbortSignal) => Promise<MentionOption[]>
  cache: MentionCache
  debounceMs?: number
}

export interface MentionSearchUpdate {
  query: string
  options: MentionOption[]
  status: MentionSearchStatus
}

/**
 * Runs one query: answers from cache straight away, otherwise after a short debounce asks
 * both directories in parallel and reports each as it lands (the slower one never holds
 * back the faster). The returned cancel aborts in-flight requests and silences late
 * answers, so a stale query can never overwrite a newer one.
 */
export function searchMentions(
  query: string,
  deps: MentionSearchDeps,
  onUpdate: (update: MentionSearchUpdate) => void,
): () => void {
  const cached = deps.cache.get(query)
  if (cached) {
    onUpdate({ query, options: cached, status: 'done' })
    return () => undefined
  }
  const controller = new AbortController()
  let cancelled = false
  let people: MentionOption[] = []
  let ai: MentionOption[] = []
  let settled = 0
  let failures = 0
  const report = () => {
    if (cancelled) return
    const done = settled === 2
    const options = [...people, ...ai]
    if (done && failures < 2) deps.cache.set(query, options)
    onUpdate({ query, options, status: done ? (failures === 2 ? 'failed' : 'done') : 'searching' })
  }
  const run = (
    lookup: MentionSearchDeps['people'],
    store: (options: MentionOption[]) => void,
  ): Promise<void> =>
    lookup(query, controller.signal).then(
      (options) => {
        store(options)
        settled++
        report()
      },
      () => {
        failures++
        settled++
        report()
      },
    )
  const timer = setTimeout(() => {
    void run(deps.people, (options) => (people = options))
    void run(deps.ai, (options) => (ai = options))
  }, deps.debounceMs ?? MENTION_DEBOUNCE_MS)
  return () => {
    cancelled = true
    clearTimeout(timer)
    controller.abort()
  }
}

const caches = new WeakMap<object, MentionCache>()

function directoryDeps(heard: HeardClient): MentionSearchDeps {
  let cache = caches.get(heard)
  if (!cache) caches.set(heard, (cache = new MentionCache()))
  return {
    cache,
    people: async (query) =>
      (await heard.matrix.searchUserDirectory({ term: query, limit: MENTION_LIMIT })).results.map(
        (entry) => ({
          userId: entry.user_id,
          name: entry.display_name?.trim() || localpart(entry.user_id),
          avatarUrl: entry.avatar_url ?? null,
        }),
      ),
    ai: async (query, signal) =>
      (await searchAi(heard, query, 0, signal)).map((entry) => ({
        userId: entry.userId,
        name: entry.name,
        avatarUrl: entry.avatarMxc,
      })),
  }
}

/**
 * @-mention suggestions for a query: people known locally show at once, cached or
 * directory results join as they arrive, and status says whether a lookup is running.
 */
export function useMentionSearch(
  heard: HeardClient,
  query: string | null,
): { options: MentionOption[]; status: MentionSearchStatus } {
  const [result, setResult] = useState<MentionSearchUpdate | null>(null)
  const deps = useMemo(() => directoryDeps(heard), [heard])
  useEffect(() => {
    if (!query) return
    return searchMentions(query, deps, setResult)
  }, [deps, query])
  const local = useMemo(() => (query ? localMentionCandidates(heard, query) : []), [heard, query])
  if (!query) return { options: [], status: 'idle' }
  const current = result?.query === query ? result : null
  const server = current?.options ?? deps.cache.prefix(query)
  return {
    options: mergeMentionOptions(heard.userId, local, server),
    status: current?.status ?? 'searching',
  }
}
