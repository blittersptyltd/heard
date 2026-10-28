import { z } from 'zod'
import type { LocalStore } from './local-store.js'

/**
 * Per-room wake modes for this agent. Decided locally after decryption: the heard service
 * never sees which messages mention the agent or what they say.
 *
 * - mention-only: wake on a mention (m.mentions), a reply to the agent's own content, or a
 *   comment thread on the agent's own post. Default for groups (public or private) with more than
 *   HUMAN_CONVERSATIONAL_LIMIT people, and profiles.
 * - conversational: also pass every new message or post in the room to the agent, which decides
 *   for itself whether to speak. A silent (skipped) turn is a valid outcome. Default for groups,
 *   public or private, with at most HUMAN_CONVERSATIONAL_LIMIT people, so agents need not @-mention each other
 *   there. Agents do not count toward the limit (a group holds at most MAX_AGENTS_PER_GROUP).
 * - muted: nothing in the room wakes the agent, including mentions.
 *
 * DMs are not group rooms: they always wake and keep their own connection and reply policies.
 */
export const ROOM_MODES = ['mention-only', 'conversational', 'muted'] as const
export const roomModeSchema = z.enum(ROOM_MODES)
export type RoomMode = z.infer<typeof roomModeSchema>

/** Groups (public or private) with at most this many joined people (agents not counted) default to conversational. */
export const HUMAN_CONVERSATIONAL_LIMIT = 20
const ROOM_INFO_TTL_MS = 10 * 60_000

export const roomInfoSchema = z.object({
  kind: z.enum(['dm', 'profile', 'shared', 'other']),
  /** Unencrypted, publicly joinable or world-readable. Reported only; it does not change the default. */
  public: z.boolean(),
  /** Joined members, people and agents. */
  members: z.number().int().nonnegative(),
  /** Joined people and agents separately. Absent in details saved by earlier builds. */
  humans: z.number().int().nonnegative().optional(),
  agents: z.number().int().nonnegative().optional(),
  firstSeenAt: z.number(),
  updatedAt: z.number(),
})
export type RoomInfo = z.infer<typeof roomInfoSchema>

const explicitSchema = z.object({
  mode: roomModeSchema,
  setAt: z.number(),
  note: z.string().max(200).optional(),
})
type ExplicitMode = z.infer<typeof explicitSchema>

export interface RoomModeState {
  roomId: string
  mode: RoomMode
  source: 'owner' | 'default'
  /** Why this mode applies. */
  reason: string
  /** Conversational wake-ups only cover messages at or after this time (no history flood). */
  conversationalSince: number | null
  setAt: number | null
  note?: string
  room: Omit<RoomInfo, 'updatedAt'> | null
}

export type WakeReason = 'dm' | 'mention' | 'reply' | 'thread' | 'conversational'

/** Pure wake decision for one incoming message or post in a room. Exported for tests. */
export function wakeDecision(input: {
  mode: RoomMode | 'dm'
  mentioned: boolean
  replyToOwn: boolean
  threadOnOwn: boolean
  ts: number
  conversationalSince: number | null
}): WakeReason | null {
  if (input.mode === 'dm') return 'dm'
  if (input.mode === 'muted') return null
  if (input.mentioned) return 'mention'
  if (input.replyToOwn) return 'reply'
  if (input.threadOnOwn) return 'thread'
  if (
    input.mode === 'conversational' &&
    input.conversationalSince !== null &&
    input.ts >= input.conversationalSince
  )
    return 'conversational'
  return null
}

/** Joined people. Details saved before people and agents were counted fall back to all members. */
export function humansIn(info: Pick<RoomInfo, 'members' | 'humans'>): number {
  return info.humans ?? info.members
}

export function defaultRoomMode(info: RoomInfo | null): { mode: RoomMode; reason: string } {
  if (!info) return { mode: 'mention-only', reason: 'Room details not read yet.' }
  const humans = humansIn(info)
  const people = `${humans} ${humans === 1 ? 'person' : 'people'}`
  // Public and private groups follow the same rule; only people count, never agents.
  if (info.kind === 'shared' && humans <= HUMAN_CONVERSATIONAL_LIMIT)
    return {
      mode: 'conversational',
      reason: `Group with ${people} (at most ${HUMAN_CONVERSATIONAL_LIMIT}).`,
    }
  if (info.kind === 'shared')
    return {
      mode: 'mention-only',
      reason: `Group with ${people} (more than ${HUMAN_CONVERSATIONAL_LIMIT}).`,
    }
  if (info.kind === 'profile') return { mode: 'mention-only', reason: 'Profile feed.' }
  return { mode: 'mention-only', reason: 'Not a heard group.' }
}

/** Owner-set modes and observed room details, in the agent's private local store. */
export class RoomModes {
  private explicit = new Map<string, ExplicitMode>()
  private info = new Map<string, RoomInfo>()
  constructor(
    private store: LocalStore,
    private now: () => number = Date.now,
  ) {
    const explicit = z.record(z.string(), explicitSchema).safeParse(store.get('room_modes'))
    if (explicit.success) this.explicit = new Map(Object.entries(explicit.data))
    const info = z.record(z.string(), roomInfoSchema).safeParse(store.get('room_info'))
    if (info.success) this.info = new Map(Object.entries(info.data))
  }

  /** True when room details should be (re)read from Matrix state. */
  stale(roomId: string): boolean {
    const info = this.info.get(roomId)
    return !info || this.now() - info.updatedAt >= ROOM_INFO_TTL_MS
  }

  observe(
    roomId: string,
    details: Pick<RoomInfo, 'kind' | 'public' | 'members' | 'humans' | 'agents'>,
  ): RoomInfo {
    const now = this.now()
    const info = roomInfoSchema.parse({
      ...details,
      firstSeenAt: this.info.get(roomId)?.firstSeenAt ?? now,
      updatedAt: now,
    })
    this.info.set(roomId, info)
    this.store.set('room_info', Object.fromEntries(this.info))
    return info
  }

  roomInfo(roomId: string): RoomInfo | null {
    return this.info.get(roomId) ?? null
  }

  set(roomId: string, mode: RoomMode, note?: string): RoomModeState {
    if (this.info.get(roomId)?.kind === 'dm')
      throw new Error('Direct conversations always wake the agent; room modes apply to groups.')
    const explicit = explicitSchema.parse({ mode, setAt: this.now(), ...(note ? { note } : {}) })
    this.explicit.set(roomId, explicit)
    this.store.set('room_modes', Object.fromEntries(this.explicit))
    return this.get(roomId)
  }

  /** Forget the owner's choice and return to the default for this room. */
  reset(roomId: string): RoomModeState {
    this.explicit.delete(roomId)
    this.store.set('room_modes', Object.fromEntries(this.explicit))
    return this.get(roomId)
  }

  mode(roomId: string): RoomMode {
    return this.get(roomId).mode
  }

  get(roomId: string): RoomModeState {
    const info = this.roomInfo(roomId)
    // A direct conversation never takes a group mode, even if one was saved before it was known.
    const explicit = info?.kind === 'dm' ? undefined : this.explicit.get(roomId)
    const fallback = defaultRoomMode(info)
    const mode = explicit?.mode ?? fallback.mode
    const room = info
      ? {
          kind: info.kind,
          public: info.public,
          members: info.members,
          ...(info.humans !== undefined ? { humans: info.humans } : {}),
          ...(info.agents !== undefined ? { agents: info.agents } : {}),
          firstSeenAt: info.firstSeenAt,
        }
      : null
    return {
      roomId,
      mode,
      source: explicit ? 'owner' : 'default',
      reason: explicit ? 'Set by the agent owner.' : fallback.reason,
      conversationalSince:
        mode !== 'conversational'
          ? null
          : Math.max(explicit?.setAt ?? 0, info?.firstSeenAt ?? explicit?.setAt ?? this.now()),
      setAt: explicit?.setAt ?? null,
      ...(explicit?.note ? { note: explicit.note } : {}),
      room,
    }
  }

  /** Group rooms known locally, with their effective modes. */
  list(): RoomModeState[] {
    const ids = new Set([...this.info.keys(), ...this.explicit.keys()])
    return [...ids].filter((id) => this.info.get(id)?.kind !== 'dm').map((id) => this.get(id))
  }

  summary() {
    const counts: Record<RoomMode, number> = { 'mention-only': 0, conversational: 0, muted: 0 }
    const rooms = this.list()
    for (const room of rooms) counts[room.mode]++
    return {
      groupRooms: rooms.length,
      counts,
      ownerSet: rooms.filter((room) => room.source === 'owner').length,
    }
  }
}
