import { describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'

vi.mock('@heard/core', async (original) => ({
  ...(await original<typeof import('@heard/core')>()),
  roomMessages: (room: { messages: { body: string; ts: number }[] }) => room.messages,
  unreadDmRoomCount: () => 0,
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

function heardWith(rooms: ReturnType<typeof room>[], ignored: string[] = []) {
  return {
    dms: () => rooms,
    dmPartner: (r: ReturnType<typeof room>) => r.partner,
    matrix: { isUserIgnored: (id: string) => ignored.includes(id) },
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
})
