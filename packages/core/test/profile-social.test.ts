import { blockUser } from '../src/safety.js'
import { disconnectConnection } from '../src/connections.js'
import { describe, expect, it, vi } from 'vitest'
import type { MatrixClient } from 'matrix-js-sdk'
import {
  followedPeople,
  profileSocialLists,
  setPublicSocialLists,
  PUBLIC_SOCIAL_EVENT,
  unfollowPublic,
} from '../src/public-profile.js'

const ME = '@brad:local'
const OTHER = '@river:local'
function room(owner: string, audience = 'everyone', membership = 'join') {
  return {
    roomId: `!${owner}-${audience}`,
    getMyMembership: () => membership,
    getMember: () => ({ name: owner, getMxcAvatarUrl: () => null }),
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.group'
          ? { getContent: () => ({ kind: 'profile', version: 1, audience }) }
          : type === 'm.room.create'
            ? { getSender: () => owner, getContent: () => ({}) }
            : null,
    },
  }
}
function client(visible = false, joinRule = 'public') {
  const sendStateEvent = vi.fn(async () => ({}))
  const state = [
    {
      type: 'au.heard.group',
      state_key: '',
      sender: OTHER,
      content: { kind: 'profile', audience: 'everyone' },
    },
    { type: 'm.room.join_rules', state_key: '', content: { join_rule: joinRule } },
    {
      type: PUBLIC_SOCIAL_EVENT,
      state_key: '',
      sender: OTHER,
      content: { version: 1, visible, following: [ME, '@blocked:local', ME] },
    },
    ...[OTHER, ME, '@blocked:local'].map((id) => ({
      type: 'm.room.member',
      state_key: id,
      content: { membership: 'join', displayname: id },
    })),
    { type: 'm.room.member', state_key: '@left:local', content: { membership: 'leave' } },
  ]
  return {
    sendStateEvent,
    state,
    matrix: {
      getUserId: () => ME,
      getAccountData: () => undefined,
      getRooms: () => [
        room(ME),
        room(OTHER),
        room('@private:local', 'connections'),
        room('@left:local', 'everyone', 'leave'),
        room('@blocked:local'),
      ],
      isUserIgnored: (id: string) => id === '@blocked:local',
      getRoomIdForAlias: async () => ({ room_id: '!public' }),
      roomState: async () => state,
      sendStateEvent,
    } as unknown as MatrixClient,
  }
}
describe('profile social lists', () => {
  it('own following excludes private profiles, self, left rooms and blocks', () => {
    expect(followedPeople(client().matrix).map((person) => person.userId)).toEqual([OTHER])
  })
  it('other lists are hidden by default and when their public profile is closed', async () => {
    for (const fake of [client(), client(true, 'invite')]) {
      expect(await profileSocialLists(fake.matrix, OTHER)).toEqual({
        visible: false,
        following: [],
        followers: [],
      })
    }
  })
  it('opted-in lists exclude owner, blocked and departed members, and deduplicate following', async () => {
    const value = await profileSocialLists(client(true).matrix, OTHER)
    expect(value.visible).toBe(true)
    expect(value.following.map((person) => person.userId)).toEqual([ME])
    expect(value.followers.map((person) => person.userId)).toEqual([ME])
  })
  it('ignores a forged visibility state', async () => {
    const fake = client(true)
    Object.assign(fake.state[2]!, { sender: '@forged:local' })
    expect((await profileSocialLists(fake.matrix, OTHER)).visible).toBe(false)
  })
  it('turning sharing off clears the published list', async () => {
    const fake = client(true)
    await setPublicSocialLists(fake.matrix, false)
    expect(fake.sendStateEvent).toHaveBeenCalledWith(
      `!${ME}-everyone`,
      PUBLIC_SOCIAL_EVENT,
      { version: 1, visible: false, following: [] },
      '',
    )
  })
})

it('disconnect removes private profile access while retaining public following', async () => {
  const leave = vi.fn(async () => ({}))
  const forget = vi.fn(async () => ({}))
  const matrix = {
    ...client().matrix,
    getRooms: () => [room(OTHER), room(OTHER, 'connections')],
    getAccountDataFromServer: async () => undefined,
    setAccountData: async () => {},
    leave,
    forget,
  } as unknown as MatrixClient
  await disconnectConnection(matrix, OTHER)
  expect(leave).toHaveBeenCalledExactlyOnceWith(`!${OTHER}-connections`)
  expect(forget).toHaveBeenCalledExactlyOnceWith(`!${OTHER}-connections`)
})

it('unfollowing updates an opted-in public list without changing private connections', async () => {
  const fake = client(true)
  const sendStateEvent = vi.fn(async () => ({}))
  const leave = vi.fn(async () => ({}))
  const matrix = {
    ...fake.matrix,
    getStateEvent: async () => ({ version: 1, visible: true, following: [OTHER] }),
    getAccountDataFromServer: async () => undefined,
    setAccountData: async () => {},
    leave,
    forget: async () => {},
    sendStateEvent,
  } as unknown as MatrixClient
  await unfollowPublic(matrix, OTHER)
  expect(leave).toHaveBeenCalledExactlyOnceWith(`!${OTHER}-everyone`)
  expect(sendStateEvent).toHaveBeenCalledWith(
    `!${ME}-everyone`,
    PUBLIC_SOCIAL_EVENT,
    { version: 1, visible: true, following: [] },
    '',
  )
})

it('a forbidden private profile hides lists while network failures remain errors', async () => {
  const fake = client()
  fake.matrix.roomState = async () => {
    throw { errcode: 'M_FORBIDDEN' }
  }
  expect((await profileSocialLists(fake.matrix, OTHER)).visible).toBe(false)
  fake.matrix.roomState = async () => {
    throw new Error('offline')
  }
  await expect(profileSocialLists(fake.matrix, OTHER)).rejects.toThrow('offline')
})

it('blocking also removes the public follow and its published list entry', async () => {
  const fake = client(true)
  const leave = vi.fn(async () => ({}))
  const sendStateEvent = vi.fn(async () => ({}))
  const matrix = {
    ...fake.matrix,
    getIgnoredUsers: () => [],
    setIgnoredUsers: async () => {},
    ban: async () => {},
    getStateEvent: async () => ({ version: 1, visible: true, following: [OTHER] }),
    getAccountDataFromServer: async () => undefined,
    setAccountData: async () => {},
    leave,
    forget: async () => {},
    sendStateEvent,
  } as unknown as MatrixClient
  await blockUser(matrix, OTHER)
  expect(leave).toHaveBeenCalledWith(`!${OTHER}-everyone`)
  expect(sendStateEvent).toHaveBeenCalledWith(
    `!${ME}-everyone`,
    PUBLIC_SOCIAL_EVENT,
    { version: 1, visible: true, following: [] },
    '',
  )
})
