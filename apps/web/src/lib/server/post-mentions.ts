import { z } from 'zod'
import type { PublicPost, PublicProfile } from './public-profile'

const MATRIX_USER_ID = z
  .string()
  .regex(/^@[^\s:]+:[^\s]+$/)
  .max(255)
export const publicMentionInput = z.object({
  roomId: z.string().min(1).max(255),
  eventId: z.string().min(1).max(255),
})

export interface PublicMentionRow {
  taggedUserId: string
  authorUserId: string
  roomId: string
  eventId: string
  postTs: number
}

export interface PublicMentionEntry extends PublicMentionRow {
  authorName: string
  authorAvatarUrl: string | null
  post: PublicPost
}

export interface PublicMentionDeps {
  loadPost?(author: string, roomId: string, eventId: string): Promise<PublicPost | null>
  loadProfile(userId: string): Promise<PublicProfile | null>
  replace(
    rows: PublicMentionRow[],
    authorUserId: string,
    roomId: string,
    eventId: string,
  ): Promise<void>
  rows(taggedUserId: string): Promise<PublicMentionRow[]>
}

export async function syncPublicPostMentions(
  deps: PublicMentionDeps,
  authorUserId: string,
  input: unknown,
): Promise<number> {
  const { roomId, eventId } = publicMentionInput.parse(input)
  const author = MATRIX_USER_ID.parse(authorUserId)
  const post = deps.loadPost
    ? await deps.loadPost(author, roomId, eventId)
    : await deps
        .loadProfile(author)
        .then((profile) =>
          profile?.roomId === roomId
            ? profile.posts.find((item) => item.eventId === eventId)
            : null,
        )
  if (!post || post.eventId !== eventId) throw new Error('The public post could not be verified.')
  const targets = Array.from(new Set(post.mentions.filter((userId) => userId !== author)))
  const rows = targets.map((taggedUserId) => ({
    taggedUserId: MATRIX_USER_ID.parse(taggedUserId),
    authorUserId: author,
    roomId,
    eventId,
    postTs: post.ts,
  }))
  await deps.replace(rows, author, roomId, eventId)
  return rows.length
}

export async function listPublicPostMentions(
  deps: PublicMentionDeps,
  taggedUserId: string,
): Promise<PublicMentionEntry[]> {
  const target = MATRIX_USER_ID.parse(taggedUserId)
  const rows = await deps.rows(target)
  const profiles = new Map<string, Promise<PublicProfile | null>>()
  const out: PublicMentionEntry[] = []
  for (const row of rows) {
    const pending = profiles.get(row.authorUserId) ?? deps.loadProfile(row.authorUserId)
    profiles.set(row.authorUserId, pending)
    const profile = await pending
    const post =
      profile?.roomId === row.roomId
        ? profile.posts.find((item) => item.eventId === row.eventId)
        : null
    if (!profile || !post || !post.mentions.includes(target)) continue
    out.push({
      ...row,
      authorName: profile.displayName,
      authorAvatarUrl: profile.avatarUrl,
      post,
    })
  }
  return out.sort((a, b) => b.postTs - a.postTs)
}
