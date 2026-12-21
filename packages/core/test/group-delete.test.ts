/**
 * Delete herd: only the creator, name confirmation, everyone removed and told, links revoked.
 * Requires `pnpm homeserver:up && pnpm homeserver:seed`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  GROUP_DELETED_REASON,
  HeardClient,
  canDeleteGroup,
  createGroup,
  deleteGroup,
  deleteNameMatches,
  deletedGroupNotice,
  deletedGroupNotices,
  groupLinkAlias,
  groups,
  isArchivedGroup,
  joinGroupById,
  joinGroupByLink,
  recordDeletedGroups,
  setGroupJoinMode,
  setGroupRole,
  setHerdFollow,
  followedHerds,
} from '../src/index.js'

const HOMESERVER_URL = process.env['HEARD_HOMESERVER_URL'] ?? 'http://localhost:6167'
const PASSWORD = process.env['HEARD_SEED_PASSWORD'] ?? 'heard-local-pass'

async function homeserverUp(): Promise<boolean> {
  try {
    return (await fetch(`${HOMESERVER_URL}/_matrix/client/versions`)).ok
  } catch {
    return false
  }
}

async function waitFor<T>(probe: () => Promise<T | null | undefined | false>, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('waitFor: timed out')
    await new Promise((r) => setTimeout(r, 200))
  }
}

describe('deleteNameMatches', () => {
  it('needs the exact name, ignoring surrounding spaces', () => {
    expect(deleteNameMatches('Mountain Bikers', 'Mountain Bikers')).toBe(true)
    expect(deleteNameMatches('Mountain Bikers', '  Mountain Bikers ')).toBe(true)
    expect(deleteNameMatches('Mountain Bikers', 'mountain bikers')).toBe(false)
    expect(deleteNameMatches('Mountain Bikers', 'Mountain')).toBe(false)
    expect(deleteNameMatches('', '')).toBe(false)
  })
})

const opts = {
  homeserverUrl: HOMESERVER_URL,
  cryptoStore: 'memory' as const,
  logLevel: 'silent' as const,
}

describe.skipIf(!(await homeserverUp()))('delete herd', () => {
  const alice = new HeardClient(opts)
  const bob = new HeardClient(opts)
  let roomId = ''
  let coOwned = ''

  beforeAll(async () => {
    await Promise.all([
      alice.login({ username: 'alice', password: PASSWORD }),
      bob.login({ username: 'bob', password: PASSWORD }),
    ])
  })
  afterAll(async () => {
    for (const c of [bob, alice])
      for (const id of [roomId, coOwned].filter(Boolean))
        await c.matrix
          .leave(id)
          .then(() => c.matrix.forget(id))
          .catch(() => undefined)
    await Promise.all([alice.logout(), bob.logout()])
  })

  it('only the creator deletes; members are removed and told; links stop working', async () => {
    const name = `Doomed ${Date.now().toString(36)}`
    roomId = await createGroup(alice.matrix, name, { publicHistory: true })
    await setGroupJoinMode(alice.matrix, roomId, 'open')
    const room = alice.matrix.getRoom(roomId)!
    const link = groupLinkAlias(room)!
    expect(await joinGroupByLink(bob.matrix, link)).toEqual({ status: 'joined', roomId })
    await alice.waitForMember(roomId, bob.userId)
    await setHerdFollow(bob.matrix, roomId, false)
    await waitFor(async () => !followedHerds(bob.matrix).has(roomId))

    // An admin at 50 cannot delete; only the creator can.
    await setGroupRole(alice.matrix, roomId, bob.userId, 'admin')
    await waitFor(async () => {
      const bobRoom = bob.matrix.getRoom(roomId)
      return bobRoom && bobRoom.getMember(bob.userId)?.powerLevel === 50
    })
    expect(canDeleteGroup(bob.matrix.getRoom(roomId)!, bob.userId)).toBe(false)
    await expect(deleteGroup(bob.matrix, roomId, name)).rejects.toThrow('creator')
    expect(canDeleteGroup(room, alice.userId)).toBe(true)
    // The wrong name changes nothing.
    await expect(deleteGroup(alice.matrix, roomId, name.toLowerCase())).rejects.toThrow('exactly')
    expect(isArchivedGroup(room)).toBe(false)

    const result = await deleteGroup(alice.matrix, roomId, name)
    expect(result).toEqual({ removed: [bob.userId], remaining: [] })
    // The creator has left (the room is kept, not forgotten, so reloads stay correct).
    await waitFor(async () => alice.matrix.getRoom(roomId)?.getMyMembership() === 'leave')
    expect(groups(alice.matrix).some((r) => r.roomId === roomId)).toBe(false)

    // bob is removed with the deleted reason and gets a notice that survives in account data.
    await waitFor(async () => bob.matrix.getRoom(roomId)?.getMyMembership() === 'leave')
    const bobRoom = bob.matrix.getRoom(roomId)!
    expect(isArchivedGroup(bobRoom)).toBe(true)
    expect(
      bobRoom.currentState.getStateEvents('m.room.member', bob.userId)?.getContent().reason,
    ).toBe(GROUP_DELETED_REASON)
    expect(deletedGroupNotice(bobRoom, bob.userId)).toMatchObject({
      roomId,
      name,
      by: alice.userId,
    })
    expect(groups(bob.matrix).some((r) => r.roomId === roomId)).toBe(false)
    await recordDeletedGroups(bob.matrix)
    await waitFor(async () =>
      (
        bob.matrix.getAccountData('au.heard.deleted_groups' as never)?.getContent() as
          { groups?: { roomId: string }[] } | undefined
      )?.groups?.some((g) => g.roomId === roomId),
    )
    expect(deletedGroupNotices(bob.matrix)[0]).toMatchObject({ roomId, name })
    // The unfollow entry is gone too.
    const follows = bob.matrix.getAccountData('au.heard.herd_follows' as never)?.getContent() as
      { unfollowed?: string[] } | undefined
    expect(follows?.unfollowed ?? []).not.toContain(roomId)

    // The link is gone and nobody can join again.
    expect(await joinGroupByLink(bob.matrix, link)).toEqual({ status: 'invalid' })
    expect((await joinGroupById(bob.matrix, roomId)).status).toBe('refused')
    // Later events are members-only, and joining is invite-only.
    const state = (await bob.matrix
      .getStateEvent(roomId, 'm.room.join_rules', '')
      .catch(() => null)) as { join_rule?: string } | null
    if (state) expect(state.join_rule).toBe('invite')
  })

  it('a co-owner at power level 100 still cannot delete; only the creator can', async () => {
    const name = `Co-owned ${Date.now().toString(36)}`
    coOwned = await createGroup(alice.matrix, name)
    await setGroupJoinMode(alice.matrix, coOwned, 'open')
    expect((await joinGroupById(bob.matrix, coOwned)).status).toBe('joined')
    await alice.waitForMember(coOwned, bob.userId)
    await alice.matrix.setPowerLevel(coOwned, bob.userId, 100)
    await waitFor(
      async () => bob.matrix.getRoom(coOwned)?.getMember(bob.userId)?.powerLevel === 100,
    )
    expect(canDeleteGroup(bob.matrix.getRoom(coOwned)!, bob.userId)).toBe(false)
    await expect(deleteGroup(bob.matrix, coOwned, name)).rejects.toThrow('creator')
    expect(isArchivedGroup(bob.matrix.getRoom(coOwned)!)).toBe(false)
    // A level-100 admin is the creator's equal only in older room versions.
    const implicitCreator = alice.matrix.getRoom(coOwned)!.getVersion() === '12'
    expect(await deleteGroup(alice.matrix, coOwned, name)).toEqual(
      implicitCreator
        ? { removed: [bob.userId], remaining: [] }
        : { removed: [], remaining: [bob.userId] },
    )
    await waitFor(async () => isArchivedGroup(bob.matrix.getRoom(coOwned)!))
    expect(groups(bob.matrix).some((r) => r.roomId === coOwned)).toBe(false)
  })
})
