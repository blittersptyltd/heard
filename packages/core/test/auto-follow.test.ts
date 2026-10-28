/**
 * Auto-follow for connections: pure unit tests over a stand-in client; no homeserver needed.
 */
import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import {
  AUTO_FOLLOW_PER_RUN,
  AUTO_FOLLOW_RETRY_MS,
  UNFOLLOWED_PUBLIC_ACCOUNT_DATA,
  autoFollowConnections,
} from '../src/index.js'

const ME = '@brad:heardme.app'

function fakeClient({
  unfollowed = [] as string[],
  ignored = [] as string[],
  followingRooms = [] as string[],
} = {}) {
  const rooms = followingRooms.map((owner) => ({
    roomId: `!p-${owner}`,
    getMyMembership: () => 'join',
    currentState: {
      getStateEvents: (type: string) => {
        if (type === 'au.heard.group')
          return { getContent: () => ({ kind: 'profile', audience: 'everyone', version: 1 }) }
        if (type === 'm.room.create') return { getSender: () => owner, getContent: () => ({}) }
        return null
      },
    },
  }))
  return {
    getUserId: () => ME,
    getRooms: () => rooms,
    isUserIgnored: (id: string) => ignored.includes(id),
    getAccountData: (type: string) =>
      type === UNFOLLOWED_PUBLIC_ACCOUNT_DATA
        ? { getContent: () => ({ users: unfollowed }) }
        : undefined,
  } as unknown as MatrixClient
}

describe('autoFollowConnections', () => {
  it('follows each connection not followed yet, skipping opt-outs, blocks and self', async () => {
    const client = fakeClient({
      unfollowed: ['@unfollowed:heardme.app'],
      ignored: ['@blocked:heardme.app'],
    })
    const follow = vi.fn(async () => '!room')
    const followed = await autoFollowConnections(client, {
      connected: () => [
        '@ai.gav_doyle:heardme.app',
        '@unfollowed:heardme.app',
        '@blocked:heardme.app',
        ME,
      ],
      follow,
    })
    expect(followed).toEqual(['@ai.gav_doyle:heardme.app'])
    expect(follow).toHaveBeenCalledTimes(1)
  })

  it('leaves rooms already followed alone (idempotent)', async () => {
    const client = fakeClient({ followingRooms: ['@ai.tilly:heardme.app'] })
    const follow = vi.fn(async () => '!room')
    expect(
      await autoFollowConnections(client, { connected: () => ['@ai.tilly:heardme.app'], follow }),
    ).toEqual([])
    expect(follow).not.toHaveBeenCalled()
  })

  it('never throws, and retries a failed follow only after the cooldown', async () => {
    const client = fakeClient()
    let now = 1_000_000
    const follow = vi.fn(async () => {
      throw Object.assign(new Error('no public profile'), { errcode: 'M_NOT_FOUND' })
    })
    const deps = { connected: () => ['@private:heardme.app'], follow, now: () => now }
    expect(await autoFollowConnections(client, deps)).toEqual([])
    expect(await autoFollowConnections(client, deps)).toEqual([])
    expect(follow).toHaveBeenCalledTimes(1)
    now += AUTO_FOLLOW_RETRY_MS
    await autoFollowConnections(client, deps)
    expect(follow).toHaveBeenCalledTimes(2)
    // A broken connection list is swallowed too.
    await expect(
      autoFollowConnections(client, {
        connected: () => {
          throw new Error('boom')
        },
      }),
    ).resolves.toEqual([])
  })

  it('spreads a large backfill over runs and does not run twice at once', async () => {
    const client = fakeClient()
    const people = Array.from({ length: 7 }, (_, i) => `@p${i}:heardme.app`)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const follow = vi.fn(async () => gate)
    const first = autoFollowConnections(client, { connected: () => people, follow })
    expect(await autoFollowConnections(client, { connected: () => people, follow })).toEqual([])
    release()
    expect(await first).toHaveLength(AUTO_FOLLOW_PER_RUN)
    expect(await autoFollowConnections(client, { connected: () => people, follow })).toHaveLength(
      AUTO_FOLLOW_PER_RUN,
    )
    expect(await autoFollowConnections(client, { connected: () => people, follow })).toHaveLength(1)
    expect(follow).toHaveBeenCalledTimes(people.length)
  })
})
