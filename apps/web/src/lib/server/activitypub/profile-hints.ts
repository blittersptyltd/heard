import 'server-only'
import type { ActorRoom } from './actors'

// Room pointers only, never identities, keys, posts or permission decisions.
// A pointer is a candidate for parallel reads and never authorises a result.
const rooms = new Map<string, { actor: ActorRoom; until: number }>()
export function rememberProfile(a: ActorRoom) {
  if (a.kind === 'Group') return
  rooms.delete(a.username)
  if (rooms.size >= 256) rooms.delete(rooms.keys().next().value!)
  rooms.set(a.username, {
    actor: { username: a.username, room_id: a.room_id, kind: a.kind },
    until: Date.now() + 300_000,
  })
}
export function profileHint(name: string) {
  const entry = rooms.get(name)
  return entry && entry.until > Date.now() ? entry.actor : undefined
}

// Speculative reads can finish after the authoritative check denies access.
export function speculate<T>(task: Promise<T>) {
  return task.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  )
}
