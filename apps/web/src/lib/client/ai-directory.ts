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
