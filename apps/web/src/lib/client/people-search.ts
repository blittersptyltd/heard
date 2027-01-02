import { localpart, privateAgentIds, serverName, type HeardClient } from '@heard/core'
import { visibleInPeople } from '@/lib/agent-role'
import { needsServerAlias, peopleQuery, personName } from '@/lib/fediverse-handle'
import { z } from 'zod'

export type PersonResult = { user_id: string; display_name?: string }
export function phoneQuery(input: string) {
  return /^[+()\d.\s-]+$/.test(input) && input.replace(/\D/g, '').length >= 7
}

export async function resolvePeopleQuery(heard: HeardClient, input: string, signal: AbortSignal) {
  if (!needsServerAlias(input)) return peopleQuery(input, heard.userId)
  // Read only the server names. Never broadcast a query to the configured peers.
  const response = await fetch('/api/heard/people?servers=1', {
    signal,
    cache: 'no-store',
    headers: { Authorization: 'Bearer ' + heard.matrix.getAccessToken() },
  }).catch(() => null)
  const data = response?.ok ? await response.json().catch(() => null) : null
  const peers = z.array(z.hostname()).safeParse(data?.peers)
  return peopleQuery(input, heard.userId, peers.success ? peers.data : [])
}

// A directory search can miss people who don't share rooms with the viewer.
// Use the same local profile read as /u/[username], only for complete member usernames.
async function exactPerson(heard: HeardClient, term: string, visible: (id: string) => boolean) {
  if (!/^[a-z0-9_]{3,32}$/i.test(term)) return []
  const user_id = '@' + term.toLowerCase() + ':' + serverName(heard.userId)
  if (!visible(user_id)) return []
  try {
    const info = await heard.matrix.getProfileInfo(user_id)
    return [{ user_id, display_name: info.displayname?.trim() || undefined }]
  } catch (e) {
    const status = (e as { httpStatus?: number })?.httpStatus
    if (status === 404 || status === 403) return []
    throw e
  }
}

const publicResults = z.object({
  people: z.array(z.object({ username: z.string(), name: z.string() })).max(12),
  partial: z.boolean(),
})
async function publicNames(heard: HeardClient, term: string, signal: AbortSignal) {
  // This GET only searches our own public profiles. POST would relay the name to peers.
  const response = await fetch('/api/heard/people?' + new URLSearchParams({ q: term }), {
    signal,
    cache: 'no-store',
  })
  if (response.status === 404) return []
  if (!response.ok) throw Error('Directory unavailable')
  const data = publicResults.parse(await response.json())
  return data.people
    .filter((p) => /^[a-z0-9_]{3,32}$/.test(p.username))
    .map((p) => ({
      user_id: '@' + p.username + ':' + serverName(heard.userId),
      display_name: p.name,
    }))
}

export function localSearch(heard: HeardClient, term: string, signal: AbortSignal) {
  const host = serverName(heard.userId)
  const ignored = new Set(heard.matrix.getIgnoredUsers())
  const privateIds = privateAgentIds(heard.matrix)
  const publicAi = new Set<string>()
  const visible = (id: string) =>
    id !== heard.userId &&
    serverName(id) === host &&
    !ignored.has(id) &&
    visibleInPeople(id, publicAi, privateIds)
  const exact = exactPerson(heard, term, visible)
  const directory = heard.matrix
    .searchUserDirectory({ term, limit: 20 })
    .then((r) => r.results.filter((p) => serverName(p.user_id) === host))
  const fallback = Promise.allSettled([exact, directory]).then(async (values) => {
    if (
      signal.aborted ||
      !personName(term) ||
      values.some((v) => v.status === 'fulfilled' && v.value.some((p) => visible(p.user_id)))
    )
      return []
    return publicNames(heard, term, signal)
  })
  return { exact, directory, fallback, visible, publicAi }
}

export function mergePeople(term: string, previous: PersonResult[], matches: PersonResult[]) {
  const byId = new Map(previous.map((p) => [p.user_id, p]))
  for (const p of matches) if (!byId.get(p.user_id)?.display_name) byId.set(p.user_id, p)
  const q = term.toLowerCase()
  const rank = (p: PersonResult) =>
    localpart(p.user_id).toLowerCase() === q ? 0 : p.display_name?.toLowerCase() === q ? 1 : 2
  return Array.from(byId.values()).sort((a, b) => rank(a) - rank(b))
}
