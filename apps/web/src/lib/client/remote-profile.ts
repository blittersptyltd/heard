import type { HeardClient } from '@heard/core'
import { mastodonAccount } from '../mastodon'
export type Profile = { username?: string; name?: string; avatar?: string; profile?: string }
// The last component of /ap/users/:id is an opaque ID. Show the host
// until we know the real username instead of presenting the ID as a handle.
export function profileHandle(actor: URL, profile?: Profile) {
  const username =
    profile?.username ||
    (mastodonAccount(actor)?.id ? undefined : actor.pathname.split('/').filter(Boolean).at(-1))
  return username ? '@' + username + '@' + actor.host : actor.host
}

export function readableName(name?: string) {
  const value = name?.trim()
  return value && !/^@[^:\s]+:[^\s]+$/.test(value) ? value : undefined
}

// Share the small, re-encoded portrait across cards in this signed-in session.
const publicScope = {}
const profiles = new WeakMap<object, Map<string, { until: number; value: Promise<Profile> }>>()
export function profileFor(
  heard: HeardClient | null,
  author: string,
  query: string,
  endpoint = '/api/activitypub/remote',
) {
  const cache =
    profiles.get(heard ?? publicScope) ??
    new Map<string, { until: number; value: Promise<Profile> }>()
  profiles.set(heard ?? publicScope, cache)
  const cached = cache.get(author)
  if (cached && cached.until > Date.now()) return cached.value
  if (cache.size >= 128) cache.delete(cache.keys().next().value!)
  const value = fetch(endpoint + '?' + query, {
    headers: heard ? { Authorization: 'Bearer ' + heard.matrix.getAccessToken() } : undefined,
  })
    .then(async (response) => (response.ok ? response.json() : {}))
    .catch(() => ({}))
  void value.then((p: Profile) => {
    if (cache.get(author)?.value === value && !p?.avatar && !readableName(p?.name))
      cache.delete(author)
  })
  cache.set(author, { until: Date.now() + 10 * 60_000, value })
  return value as Promise<Profile>
}
