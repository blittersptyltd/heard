import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import type { HeardClient } from '@heard/core'
import { ProfileRelationships } from './profile-relationships'

const ME = '@brad:heardme.app'
const RIVER = '@river:heardme.app'
function fixture() {
  const settings = new Map<string, unknown>()
  let visible = false
  const following = new Set([RIVER])
  const ownFollowing = () => [...following]
  const names: Record<string, string> = {
    [ME]: 'Brad Down',
    [RIVER]: 'River Park',
    '@salem:heardme.app': 'Salem Silva',
  }
  const room = (owner: string) => ({
    roomId: owner,
    on: () => {},
    off: () => {},
    removeListener: () => {},
    getLiveTimeline: () => ({ getEvents: () => [] }),
    getMyMembership: () => (owner === ME || following.has(owner) ? 'join' : 'leave'),
    getMember: () => ({ name: names[owner], getMxcAvatarUrl: () => null }),
    currentState: {
      getStateEvents: (type: string) =>
        type === 'au.heard.group'
          ? { getContent: () => ({ kind: 'profile', version: 1, audience: 'everyone' }) }
          : type === 'm.room.create'
            ? { getSender: () => owner, getContent: () => ({}) }
            : null,
    },
  })
  const rooms = [room(ME), room(RIVER)]
  return {
    userId: ME,
    connections: () => [],
    pendingConnections: () => [],
    matrix: {
      on: () => {},
      off: () => {},
      removeListener: () => {},
      getUserId: () => ME,
      getAccessToken: () => 'fixture-token',
      getRooms: () => rooms,
      getRoom: (id: string) => rooms.find((room) => room.roomId === id),
      getAccountData: (key: string) =>
        settings.has(key) ? { getContent: () => settings.get(key) } : undefined,
      getAccountDataFromServer: async () => undefined,
      setAccountData: async (key: string, value: unknown) => {
        settings.set(key, value)
      },
      isUserIgnored: () => false,
      getIgnoredUsers: () => [],
      getProfileInfo: async (id: string) => ({ displayname: names[id] }),
      getRoomIdForAlias: async () => ({ room_id: ME }),
      getStateEvent: async () => ({ version: 1, visible, following: ownFollowing() }),
      sendStateEvent: async (_room: string, _type: string, value: { visible: boolean }) => {
        visible = value.visible
      },
      leave: async (id: string) => {
        following.delete(id)
      },
      forget: async () => {},
      roomState: async () => [
        {
          type: 'au.heard.group',
          state_key: '',
          sender: ME,
          content: { kind: 'profile', audience: 'everyone' },
        },
        { type: 'm.room.join_rules', state_key: '', content: { join_rule: 'public' } },
        {
          type: 'au.heard.public_social',
          state_key: '',
          sender: ME,
          content: { version: 1, visible, following: ownFollowing() },
        },
        ...[ME, RIVER, '@salem:heardme.app'].map((id) => ({
          type: 'm.room.member',
          state_key: id,
          content: { membership: 'join', displayname: names[id] },
        })),
      ],
    },
  } as unknown as HeardClient
}
function Profile() {
  const [heard] = useState(fixture)
  return (
    <div className="mx-auto max-w-xl p-4">
      <h1 className="text-xl font-semibold">Brad Down</h1>
      <p>@brad</p>
      <ProfileRelationships heard={heard} userId={ME} settings />
    </div>
  )
}
const meta = { title: 'Heard/Profile relationships', component: Profile } satisfies Meta<
  typeof Profile
>
export default meta
type Story = StoryObj<typeof meta>
export const Manage: Story = {}
