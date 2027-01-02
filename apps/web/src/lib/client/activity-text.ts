import { previewText, type HeardNotification } from '@heard/core'

/** Short quotes keep each Activity row to a glance: what it is about, and what they said. */
export const TARGET_PREVIEW = 40
export const SNIPPET_PREVIEW = 90

export interface ActivityContext {
  /** Text of the post or message the activity is about, decrypted on this device; null if unknown. */
  target: string | null
  /** Group name when it happened in a group or group chat. */
  group: string | null
}

const quote = (text: string, max: number) =>
  `“${previewText(text.replace(/\s+/g, ' ').trim(), max)}”`

/** "commented in Riders on “Nice one I am heading…”" plus the comment's own snippet. */
export function activityText(
  n: Pick<HeardNotification, 'kind' | 'body' | 'chat' | 'postId'>,
  { target, group }: ActivityContext,
  { full = false } = {},
): { action: string; snippet: string | null } {
  const where = group ? ` in ${group}` : ''
  const about = target?.trim() ? quote(target, TARGET_PREVIEW) : null
  const said = n.body.trim() ? (full ? n.body.trim() : quote(n.body, SNIPPET_PREVIEW)) : null
  switch (n.kind) {
    case 'comment':
      return { action: `commented${where} on ${about ?? 'your post'}`, snippet: said }
    case 'reply':
      return {
        action: `replied${where} to ${about ?? (n.chat ? 'your message' : 'your comment')}`,
        snippet: said,
      }
    case 'reaction':
      return {
        action: `reacted ${n.body}${where} to ${about ?? (n.chat ? 'your message' : 'your post')}`,
        snippet: null,
      }
    case 'mention':
      return {
        action: n.chat
          ? `mentioned you${where}`
          : n.postId && about
            ? `mentioned you${where} on ${about}`
            : `mentioned you${where}`,
        snippet: said,
      }
  }
}
