import { z } from 'zod'
import { serverEnv } from '@/lib/server/env'

/** Reads room metadata using the caller’s identity; never messages or encryption keys. */
export async function sharedGroupCreator(
  authorization: string,
  roomId: string,
): Promise<string | null> {
  return (await sharedGroupAuthority(authorization, roomId))?.creator ?? null
}

/** Power level that may delete a herd (the creator's). Same rule as canDeleteGroup in core. */
export const DELETE_GROUP_POWER_LEVEL = 100

/**
 * Whether `userId` may delete this herd, read from room state with the caller's own token: they
 * are its creator or at power level 100. Server code cannot import @heard/core.
 */
export async function mayDeleteSharedGroup(
  authorization: string,
  roomId: string,
  userId: string,
): Promise<boolean> {
  const authority = await sharedGroupAuthority(authorization, roomId)
  if (!authority) return false
  return (
    authority.creator === userId ||
    (authority.levels[userId] ?? authority.usersDefault) >= DELETE_GROUP_POWER_LEVEL
  )
}

async function sharedGroupAuthority(
  authorization: string,
  roomId: string,
): Promise<{
  creator: string | null
  levels: Record<string, number>
  usersDefault: number
} | null> {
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
  const power = events.find((e) => e.type === 'm.room.power_levels' && e.state_key === '')?.content
  const users = z
    .record(z.string(), z.number())
    .catch({})
    .parse(power?.users ?? {})
  const usersDefault = z
    .number()
    .catch(0)
    .parse(power?.users_default ?? 0)
  return {
    creator: events.find((e) => e.type === 'm.room.create' && e.state_key === '')?.sender ?? null,
    levels: users,
    usersDefault,
  }
}
