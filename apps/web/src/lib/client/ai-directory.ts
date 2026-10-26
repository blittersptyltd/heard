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
