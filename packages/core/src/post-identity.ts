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
