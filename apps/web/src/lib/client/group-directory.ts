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
      throw new Error('Could not load or save community details.')
    return z
      .object({
        entry: directoryInput.nullable().optional(),
        entries: z.array(directoryInput).optional(),
      })
      .parse(await response.json())
  } catch (error) {
    throw error instanceof Error ? error : new Error('Could not load community details.')
  }
}

export async function saveDirectoryImage(
  heard: HeardClient,
  roomId: string,
  imageMxc: string | null,
) {
  const response = await fetch('/api/group-directory', {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${heard.matrix.getAccessToken() ?? ''}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ roomId, imageMxc }),
  })
  if (!response.ok || (await response.json())?.imageMxc !== imageMxc)
    throw new Error('Could not save the community image.')
}

/** The directory's page size; a full page means there may be more after it. */
export const DIRECTORY_PAGE_SIZE = 24

export type DiscoverEntry = DirectoryEntry & { requested: boolean }

/**
 * Directory results for "Discover communities", minus communities the user already has somewhere else on the
 * page: joined communities are under "Your communities" and invitations under "Community invitations". Banned
 * communities are hidden too, since they cannot be joined. A community the user has asked to join (Matrix
 * knock) stays, marked `requested`, so it can still be found.
 */
export function discoverEntries(
  entries: readonly DirectoryEntry[],
  membershipOf: (roomId: string) => string | undefined | null,
): DiscoverEntry[] {
  return entries.flatMap((entry) => {
    const membership = membershipOf(entry.roomId)
    if (membership === 'join' || membership === 'invite' || membership === 'ban') return []
    return [{ ...entry, requested: membership === 'knock' }]
  })
}
