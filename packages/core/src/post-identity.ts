import { z } from 'zod'

export const MAX_CONTENT_WARNING = 500
export const warningFields = {
  contentWarning: z.string().trim().max(MAX_CONTENT_WARNING).optional(),
  sensitive: z.boolean().optional(),
}

export interface PostWarnings {
  contentWarning?: string
  sensitive?: boolean
}

/** Omit unset flags so older posts and unmarked publications retain their wire format. */
export function postWarnings({ contentWarning, sensitive }: PostWarnings): PostWarnings {
  const warning =
    typeof contentWarning === 'string' ? contentWarning.trim().slice(0, MAX_CONTENT_WARNING) : ''
  return {
    ...(warning && { contentWarning: warning }),
    ...(sensitive === true && { sensitive: true }),
  }
}

/** A permalink identifies the logical post. Matrix relations always use the local event ID. */
export const POST_AUDIENCE_POINTER = 'au.heard.post.audience'

export function postOrigin(value: unknown): { id: string; ts: number } | undefined {
  if (!value || typeof value !== 'object') return
  const { id, ts } = value as Record<string, unknown>
  if (
    typeof id === 'string' &&
    /^\$[^\s/]{1,254}$/.test(id) &&
    typeof ts === 'number' &&
    Number.isSafeInteger(ts) &&
    ts > 0
  )
    return { id, ts }
}

/** A quote stores only the public original's actor and event, never a copy of its content. */
export interface PostQuote {
  actor: string
  event: string
}

export function postQuote(value: unknown): PostQuote | undefined {
  if (!value || typeof value !== 'object') return
  const { actor, event } = value as Record<string, unknown>
  if (
    typeof actor === 'string' &&
    /^[a-z0-9][a-z0-9._-]{0,127}$/.test(actor) &&
    typeof event === 'string' &&
    /^\$[\w-]{1,255}$/.test(event)
  )
    return { actor, event }
}
