import { z } from 'zod'
import { serverEnv } from '@/lib/server/env'

/** Reads room metadata using the caller’s identity; never messages or encryption keys. */
export async function sharedGroupCreator(
  authorization: string,
  roomId: string,
): Promise<string | null> {
  const response = await fetch(
    `${serverEnv().HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`,
    { headers: { Authorization: authorization }, cache: 'no-store' },
  )
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
    return null
  const parsed = z
    .array(
      z.object({
        type: z.string(),
        sender: z.string(),
        state_key: z.string(),
        content: z.record(z.string(), z.unknown()),
      }),
    )
    .safeParse(await response.json())
  if (!parsed.success) return null
  const events = parsed.data
  if (
    !events.some(
      (e) => e.type === 'au.heard.group' && e.state_key === '' && e.content.kind === 'shared',
    )
  )
    return null
  return events.find((e) => e.type === 'm.room.create' && e.state_key === '')?.sender ?? null
}
