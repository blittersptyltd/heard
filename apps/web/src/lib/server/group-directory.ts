import { z } from 'zod'

export const directoryInput = z.object({
  roomId: z
    .string()
    .trim()
    .regex(/^![^:]+:.+$/)
    .max(255),
  name: z.string().trim().min(1).max(64),
  description: z.string().trim().max(1000),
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
    throw new Error('Only the group creator can change its listing.')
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
