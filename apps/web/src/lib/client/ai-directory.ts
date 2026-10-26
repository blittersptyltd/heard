import { z } from 'zod'
import type { HeardClient } from '@heard/core'
import { aiListing } from '@/lib/server/ai-directory'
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
