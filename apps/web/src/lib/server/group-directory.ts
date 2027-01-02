import { herdRoomIdSchema } from '@heard/core/herd-content'
import { z } from 'zod'
import { herdTagsSchema } from '@/lib/herd-tags'

export const directoryInput = z.object({
  roomId: z.string().trim().pipe(herdRoomIdSchema),
  name: z.string().trim().min(1).max(64),
  description: z.string().trim().max(1000),
  // Omission from an older client preserves existing tags; [] explicitly clears them.
  tags: herdTagsSchema.optional(),
  imageMxc: z
    .string()
    .regex(/^mxc:\/\/[^/]+\/[^/?#]+$/)
    .max(500)
    .nullable(),
  listed: z.boolean(),
  joinMode: z.enum(['open', 'approval']),
})
export type DirectoryEntry = z.infer<typeof directoryInput>
export interface DirectoryDeps {
  creator(roomId: string): Promise<string | null>
  save(entry: DirectoryEntry, owner: string): Promise<void>
  read(roomId: string): Promise<DirectoryEntry | null>
  search(query: string, offset: number): Promise<DirectoryEntry[]>
}
export async function saveDirectory(deps: DirectoryDeps, user: string, input: unknown) {
  const entry = directoryInput.parse(input)
  if ((await deps.creator(entry.roomId)) !== user)
    throw new Error('Only the community creator can change its listing.')
  await deps.save(entry, user)
  return entry
}
export async function readDirectory(deps: DirectoryDeps, user: string, roomId: string) {
  const entry = await deps.read(roomId)
  // Private metadata is visible only to its creator through this directory endpoint.
  if (entry?.listed) return entry
  if ((await deps.creator(roomId)) !== user) return null
  return entry
}

export interface ArchiveDeps {
  mayDelete(roomId: string, user: string): Promise<boolean>
  unlist(roomId: string): Promise<void>
}
/**
 * Delete community, server side: unlists the directory row (kept, not deleted, so an operator can undo
 * within 30 days). Only the creator may, checked from room state.
 */
export async function archiveDirectory(deps: ArchiveDeps, user: string, input: unknown) {
  const { roomId } = z.object({ roomId: directoryInput.shape.roomId }).parse(input)
  if (!(await deps.mayDelete(roomId, user)))
    throw new Error('Only the community creator can delete this community.')
  await deps.unlist(roomId)
  return { roomId }
}
