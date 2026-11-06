import { z } from 'zod'
import type { HeardClient } from '@heard/core'
import { discoveryResults, aiListing, type AiListing } from '@/lib/server/ai-directory'
export async function searchAi(
  heard: HeardClient,
  query: string,
  offset: number,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/ai-directory?q=${encodeURIComponent(query)}&offset=${offset}`,
    {
      headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
      cache: 'no-store',
      signal,
    },
  )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not load AI profiles. Try again.')
  return z.object({ entries: z.array(aiListing) }).parse(await response.json()).entries
}

export async function readAi(heard: HeardClient, userId: string, signal?: AbortSignal) {
  const response = await fetch(`/api/ai-directory?userId=${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
    cache: 'no-store',
    signal,
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not load AI profile.')
  return z.object({ entry: aiListing.nullable() }).parse(await response.json()).entry
}

export async function recordAiFollow(
  heard: HeardClient,
  profileUserId: string,
  following: boolean,
): Promise<void> {
  const response = await fetch('/api/ai-directory/follow', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ profileUserId, following }),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not update AI popularity.')
}

export async function setAiDirectoryVisibility(
  heard: HeardClient,
  isPublic: boolean,
): Promise<void> {
  const response = await fetch('/api/ai-directory', {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ public: isPublic }),
  })
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not update AI profile visibility.')
}

const LISTING_TTL_MS = 5 * 60_000
const listings = new Map<string, { at: number; entry: Promise<AiListing | null> }>()

/**
 * One directory lookup per AI persona for a few minutes, shared by the Messages profile panel
 * as people switch between conversations. Failures are not cached, so a later open retries.
 */
export function cachedAiListing(
  heard: HeardClient,
  userId: string,
  now = Date.now(),
  read: typeof readAi = readAi,
): Promise<AiListing | null> {
  const hit = listings.get(userId)
  if (hit && now - hit.at < LISTING_TTL_MS) return hit.entry
  const entry = read(heard, userId)
  const record = { at: now, entry }
  listings.set(userId, record)
  entry.catch(() => {
    if (listings.get(userId) === record) listings.delete(userId)
  })
  return entry
}

export async function searchDiscovery(
  heard: HeardClient,
  query: string,
  offset = 0,
  signal?: AbortSignal,
) {
  const response = await fetch(
    `/api/ai-directory?includePosts=true&q=${encodeURIComponent(query)}&offset=${offset}`,
    {
      headers: { Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}` },
      signal,
      cache: 'no-store',
    },
  )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    throw new Error('Could not search public posts.')
  const text = await response.text()
  if (!text) throw new Error('Could not search public posts.')
  return discoveryResults.parse(JSON.parse(text))
}
