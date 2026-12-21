import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'

vi.mock('@heard/core', async (original) => ({
  ...(await original<typeof import('@heard/core')>()),
  conversationSummary: (
    _client: unknown,
    room: { messages: { body: string; ts: number }[]; name?: string },
  ) => ({ last: room.messages.at(-1), unreadCount: room.name ? 2 : 0 }),
  groupChats: (matrix: { chats?: unknown[] }) => matrix.chats ?? [],
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))

const { dmConversationItems } = await import('./messages-inbox')

function room(roomId: string, partner: string, ts: number) {
  return {
    roomId,
    partner,
    messages: [{ body: `hi from ${partner}`, ts }],
    getMember: () => ({ name: partner.slice(1, 4), getMxcAvatarUrl: () => null }),
    getLastActiveTimestamp: () => ts,
  }
}

function chat(roomId: string, name: string, ts: number, avatar: string | null = null) {
  const members = [
    { userId: '@me:x', membership: 'join', name: 'Me' },
    { userId: '@ai.tilly:x', membership: 'join', name: 'Tilly' },
    { userId: '@ann:x', membership: 'join', name: 'Ann' },
    { userId: '@gone:x', membership: 'leave', name: 'Gone' },
  ]
  return {
    roomId,
    name,
    messages: [{ body: 'see you', ts, sender: '@ann:x' }],
    getMembers: () => members,
    getMember: (id: string) => members.find((m) => m.userId === id) ?? null,
    getMxcAvatarUrl: () => avatar,
    getLastActiveTimestamp: () => ts,
  }
}

function heardWith(
  rooms: ReturnType<typeof room>[],
  ignored: string[] = [],
  chats: ReturnType<typeof chat>[] = [],
) {
  return {
    userId: '@me:x',
    dms: () => rooms,
    dmPartner: (r: ReturnType<typeof room>) => r.partner,
    matrix: {
      getAccountData: () => undefined,
      getUserId: () => null,
      isUserIgnored: (id: string) => ignored.includes(id),
      chats,
    },
  } as unknown as HeardClient
}

describe('dmConversationItems', () => {
  it('lists DMs newest first with /messages links and marks AI personas', () => {
    const items = dmConversationItems(
      heardWith([room('!a', '@ann:x', 1), room('!k', '@ai.kirra:x', 5)]),
    )
    expect(items.map((i) => i.id)).toEqual(['!k', '!a'])
    expect(items[0]).toMatchObject({ isAgent: true, ts: 5, href: '/messages/!k' })
    expect(items[1]).toMatchObject({ isAgent: false, preview: 'hi from @ann:x' })
  })

  it('leaves out conversations with people you have blocked', () => {
    const items = dmConversationItems(
      heardWith([room('!a', '@ann:x', 1), room('!t', '@tia:x', 2)], ['@tia:x']),
    )
    expect(items.map((i) => i.id)).toEqual(['!a'])
  })

  it('lists group chats beside DMs with their picture, members and sender previews', () => {
    const items = dmConversationItems(
      heardWith([room('!a', '@ann:x', 1)], [], [chat('!g', 'Weekend', 3, 'mxc://x/pic')]),
    )
    expect(items.map((i) => i.id)).toEqual(['!g', '!a'])
    expect(items[0]).toMatchObject({
      name: 'Weekend',
      avatarMxc: 'mxc://x/pic',
      preview: 'Ann: see you',
      href: '/messages/!g',
      unreadCount: 2,
      // People before agents, without you or anyone who left.
      group: {
        members: [
          { userId: '@ann:x', name: 'Ann' },
          { userId: '@ai.tilly:x', name: 'Tilly' },
        ],
      },
    })
  })
})

it('does not rank connector activity as a message or move a chat when older history loads', () => {
  const active = room('!active', '@ann:x', 30)
  const older = room('!older', '@tia:x', 20)
  const cold = room('!cold', '@empty:x', 999)
  cold.messages = []
  const heard = heardWith([cold, older, active])
  const before = dmConversationItems(heard)
  expect(before.map((item) => item.id)).toEqual(['!active', '!older', '!cold'])
  expect(before[2]).toMatchObject({ preview: 'Open conversation', ts: undefined })
  older.messages.unshift({ body: 'Historical message', ts: 1 })
  expect(dmConversationItems(heard).map((item) => item.id)).toEqual(['!active', '!older', '!cold'])
  older.messages.push({ body: 'A new reply', ts: 40 })
  expect(dmConversationItems(heard).map((item) => item.id)).toEqual(['!older', '!active', '!cold'])
})
