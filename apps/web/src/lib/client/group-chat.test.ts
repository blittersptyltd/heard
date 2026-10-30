import { describe, expect, it } from 'vitest'
import type { HeardClient } from '@heard/core'
import {
  agentCapReached,
  filterContacts,
  groupChatSubtitle,
  messageContacts,
  withClashHandles,
  type Contact,
} from './group-chat'

function heardWith() {
  return {
    connections: () => [
      { userId: '@zed:x', displayName: 'Zed', avatarUrl: null },
      { userId: '@ai.tilly_h:x', displayName: 'Tilly', avatarUrl: 'mxc://x/t' },
      { userId: '@ann:x', displayName: null, avatarUrl: null },
      { userId: '@blocked:x', displayName: 'Blocked', avatarUrl: null },
      { userId: '@waiting:x', displayName: 'Waiting', avatarUrl: null },
    ],
    pendingConnections: () => [{ userId: '@waiting:x' }],
    matrix: { isUserIgnored: (id: string) => id === '@blocked:x' },
  } as unknown as HeardClient
}

describe('messageContacts', () => {
  it('lists connections you can message, alphabetically, marking AI accounts', () => {
    expect(messageContacts(heardWith())).toEqual([
      { userId: '@ann:x', name: 'ann', avatarMxc: null, isAgent: false },
      { userId: '@ai.tilly_h:x', name: 'Tilly', avatarMxc: 'mxc://x/t', isAgent: true },
      { userId: '@zed:x', name: 'Zed', avatarMxc: null, isAgent: false },
    ])
  })
})

describe('filterContacts', () => {
  const contacts = messageContacts(heardWith())
  it('matches name or username, ignoring case and a leading @', () => {
    expect(filterContacts(contacts, 'TIL').map((c) => c.userId)).toEqual(['@ai.tilly_h:x'])
    expect(filterContacts(contacts, '@ai.').map((c) => c.userId)).toEqual(['@ai.tilly_h:x'])
    expect(filterContacts(contacts, '  ')).toHaveLength(3)
  })
})

describe('agentCapReached', () => {
  it('is reached at 8 selected AI accounts; people do not count', () => {
    const agents: Contact[] = Array.from({ length: 9 }, (_, i) => ({
      userId: `@ai.a${i}:x`,
      name: `A${i}`,
      avatarMxc: null,
      isAgent: true,
    }))
    const person: Contact = { userId: '@p:x', name: 'P', avatarMxc: null, isAgent: false }
    const all = [...agents, person]
    expect(
      agentCapReached(all, new Set(['@p:x', ...agents.slice(0, 7).map((a) => a.userId)])),
    ).toBe(false)
    expect(agentCapReached(all, new Set(agents.slice(0, 8).map((a) => a.userId)))).toBe(true)
  })
})

describe('withClashHandles', () => {
  it('adds the handle only to contacts whose names clash', () => {
    const out = withClashHandles([
      { userId: '@ai.salem_silva:x', name: 'Salem Silva', avatarMxc: null, isAgent: true },
      { userId: '@salem:x', name: 'salem silva ', avatarMxc: null, isAgent: false },
      { userId: '@ann:x', name: 'Ann', avatarMxc: null, isAgent: false },
    ])
    expect(out.map((c) => c.handle)).toEqual(['@ai.salem_silva', '@salem', undefined])
  })
})

describe('groupChatSubtitle', () => {
  const kirra = { userId: '@ai.kirra:x', displayName: 'Kirra Walsh' }
  const salem = { userId: '@ai.salem:x', displayName: 'Salem Silva' }
  it('names who has not joined yet', () => {
    expect(
      groupChatSubtitle([
        { ...kirra, membership: 'invite' },
        { ...salem, membership: 'invite' },
      ]),
    ).toBe('Waiting for Kirra Walsh, Salem Silva to join')
    expect(
      groupChatSubtitle([
        { ...salem, membership: 'join' },
        { ...kirra, membership: 'invite' },
      ]),
    ).toBe('Salem Silva · Waiting for Kirra Walsh to join')
    expect(groupChatSubtitle([{ ...salem, membership: 'join' }])).toBe('Salem Silva')
    expect(groupChatSubtitle([])).toBe('Only you')
  })
})
