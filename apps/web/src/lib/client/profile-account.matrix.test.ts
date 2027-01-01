import { expect, it, vi } from 'vitest'
import { HeardClient, followPublic, getPublicProfileRoom } from '@heard/core'
import { filterAs, saveFilterAs } from './filter-as'
import { localAccountTypes, saveAccountType, setProfileVisibility } from './profile-account'

// Only use a freshly seeded disposable loopback homeserver.
const homeserverUrl = process.env.HEARD_BADGE_TEST_SERVER ?? ''
it.runIf(/^http:\/\/127\.0\.0\.1:\d+$/.test(homeserverUrl))(
  'carries the account badge to a new public room and synchronises it to followers',
  async () => {
    const opts = { homeserverUrl, cryptoStore: 'memory' as const, logLevel: 'silent' as const }
    const alice = new HeardClient(opts)
    const bob = new HeardClient(opts)
    const password = process.env.HEARD_SEED_PASSWORD ?? 'heard-local-pass'
    try {
      await alice.login({ username: 'alice', password })
      await bob.login({ username: 'bob', password })
      const privateRoom = await alice.ensureProfileRoom()
      await saveAccountType(alice.matrix, privateRoom, 'automated')
      await vi.waitFor(
        () => expect(localAccountTypes(alice.matrix).get(alice.userId)).toBe('automated'),
        { timeout: 5000 },
      )
      await setProfileVisibility(alice.matrix, true, 'Alice')
      const roomId = getPublicProfileRoom(alice.matrix)!.roomId
      await followPublic(bob.matrix, alice.userId)
      const badge = () => localAccountTypes(bob.matrix).get(alice.userId)
      await vi.waitFor(() => expect(badge()).toBe('automated'), { timeout: 5000 })
      await expect(saveAccountType(bob.matrix, roomId, 'organisation')).rejects.toThrow()
      const otherDevice = new HeardClient(opts)
      const actor = 'https://mastodon.xyz/users/privacyint'
      try {
        await otherDevice.login({ username: 'bob', password })
        for (const subject of [actor, alice.userId]) {
          await saveFilterAs(bob, subject, 'automated')
          await vi.waitFor(() => expect(filterAs(otherDevice, subject)).toBe('automated'), {
            timeout: 5000,
          })
          await saveFilterAs(bob, subject, 'organisation')
          await vi.waitFor(() => expect(filterAs(otherDevice, subject)).toBe('organisation'), {
            timeout: 5000,
          })
          expect(filterAs(alice, subject)).toBe('default')
          await saveFilterAs(bob, subject, 'default')
          await vi.waitFor(() => expect(filterAs(otherDevice, subject)).toBe('default'), {
            timeout: 5000,
          })
        }
        expect(badge()).toBe('automated')
      } finally {
        await otherDevice.logout()
      }
      await saveAccountType(alice.matrix, roomId)
      await vi.waitFor(() => expect(badge()).toBeUndefined(), { timeout: 5000 })
    } finally {
      await Promise.allSettled([alice.logout(), bob.logout()])
    }
  },
  60000,
)
