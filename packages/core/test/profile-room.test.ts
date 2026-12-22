/**
 * Profile room: created once, typed as a heard profile, and only the owner can post.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { EventType, type Room } from 'matrix-js-sdk'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  HEARD_POST_EVENT_TYPE,
  HeardClient,
  heardGroupState,
  isProfileRoomOf,
  isValidPost,
  profileAliasFor,
  roomPosts,
} from '../src/index.js'

it.each(['11', '12'])(
  'recognises implicit profile creator power only in v12 (room v%s)',
  (version) => {
    const owner = '@owner:test'
    const state = {
      'au.heard.group': { getContent: () => ({ kind: 'profile', version: 1, allowAgents: true }) },
      [EventType.RoomPowerLevels]: { getContent: () => ({ users: {}, users_default: 0 }) },
      [EventType.RoomCreate]: {
        getContent: () => ({ room_version: version, creator: '@other:test' }),
        getSender: () => owner,
      },
    }
    const room = {
      currentState: { getStateEvents: (type: string) => state[type as keyof typeof state] },
    } as unknown as Room
    const post = (sender: string) => ({
      getSender: () => sender,
      getType: () => HEARD_POST_EVENT_TYPE,
    })
    expect(isValidPost(room, post(owner))).toBe(version === '12')
    expect(isValidPost(room, post('@other:test'))).toBe(false)
  },
)

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('profile room', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let roomId: string

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })

  afterAll(async () => {
    // A real profile room is permanent. Tests leave and forget every profile room so the
    // next run creates a fresh one and the idempotency check stays honest.
    const profileRooms = alice.matrix.getRooms().filter((r) => isProfileRoomOf(r, alice.userId))
    for (const room of profileRooms) {
      for (const c of [bob, alice]) {
        await c.matrix
          .leave(room.roomId)
          .then(() => c.matrix.forget(room.roomId))
          .catch(() => undefined)
      }
    }
    await alice.matrix.deleteAlias(profileAliasFor(alice.userId)).catch(() => undefined)
    await alice.matrix.setAccountData('au.heard.profile_room', {}).catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('is created once with the heard state and owner-only posting', async () => {
    const [first, second] = await Promise.all([
      alice.ensureProfileRoom('Alice'),
      alice.ensureProfileRoom('Alice'),
    ])
    expect(second).toBe(first)
    roomId = first
    expect(await alice.ensureProfileRoom('Alice')).toBe(roomId)
    expect(alice.profileRoomId).toBe(roomId)

    const room = alice.matrix.getRoom(roomId)!
    expect(heardGroupState(room)).toEqual({ kind: 'profile', version: 1, allowAgents: true })
    expect(room.hasEncryptionStateEvent()).toBe(true)
    expect(room.name).toBe('Alice')

    // Owner can post.
    const post = await alice.matrix.sendEvent(
      roomId,
      HEARD_POST_EVENT_TYPE as never,
      { body: 'hello' } as never,
    )
    expect(post.event_id).toMatch(/^\$/)

    // A connection can comment and react but not post.
    const invited = bob.waitForInvite()
    await alice.invite(roomId, bob.userId)
    expect(await invited).toBe(roomId)
    await bob.join(roomId)
    await alice.waitForMember(roomId, bob.userId)
    await bob.waitForMember(roomId, bob.userId)
    await expect(bob.sendText(roomId, 'nice')).resolves.toMatch(/^\$/)

    // In an encrypted room the server only sees m.room.encrypted, so it cannot reject
    // bob's post by type. heard rejects it on the client: it is not a valid post.
    const sneaky = await bob.matrix.sendEvent(
      roomId,
      HEARD_POST_EVENT_TYPE as never,
      { body: 'sneaky' } as never,
    )
    const seen = await waitFor(async () => {
      const ev = room
        .getLiveTimeline()
        .getEvents()
        .find((e) => e.getId() === sneaky.event_id)
      if (ev?.isBeingDecrypted()) await ev.getDecryptionPromise()
      return ev && !ev.isBeingDecrypted() ? ev : null
    })
    expect(seen.getType()).toBe(HEARD_POST_EVENT_TYPE)
    expect(isValidPost(room, seen)).toBe(false)
    const own = room
      .getLiveTimeline()
      .getEvents()
      .find((e) => e.getId() === post.event_id)!
    if (own.isBeingDecrypted()) await own.getDecryptionPromise()
    expect(isValidPost(room, own)).toBe(true)
  }, 60_000)

  it('display name and avatar update the profile and the room', async () => {
    await alice.setDisplayName('Alice D')
    expect(await alice.getDisplayName()).toBe('Alice D')
    await waitFor(async () => alice.matrix.getRoom(roomId)!.name === 'Alice D')

    const png = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })
    const mxc = await alice.setAvatar(png, 'image/png')
    expect(mxc).toMatch(/^mxc:\/\//)
    const profile = await alice.matrix.getProfileInfo(alice.userId)
    expect(profile.avatar_url).toBe(mxc)
    const photoPost = await waitFor(async () => {
      const post = roomPosts(alice.matrix.getRoom(roomId)!).find(
        (item) => item.body === 'Updated my profile photo',
      )
      return post?.images.length ? post : null
    })
    expect(photoPost.images[0]?.file?.url).toMatch(/^mxc:\/\//)
    expect(photoPost.images[0]?.url).toBeUndefined()
  }, 60_000)
})

async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}
