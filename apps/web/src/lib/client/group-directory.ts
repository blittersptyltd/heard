import { z } from 'zod'
import type { HeardClient } from '@heard/core'
// Validation is shared; the schema module has no server dependencies.
import { directoryInput, type DirectoryEntry } from '@/lib/server/group-directory'
export type { DirectoryEntry }
export async function directoryRequest(heard: HeardClient, query: string, entry?: DirectoryEntry) {
  try {
    const response = await fetch(`/api/group-directory${query}`, {
      method: entry ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
        'Content-Type': 'application/json',
      },
      ...(entry ? { body: JSON.stringify(entry) } : {}),
    })
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
      throw new Error('Could not load or save group details.')
    return z
      .object({
        entry: directoryInput.nullable().optional(),
        entries: z.array(directoryInput).optional(),
      })
      .parse(await response.json())
  } catch (error) {
    throw error instanceof Error ? error : new Error('Could not load group details.')
  }
}
