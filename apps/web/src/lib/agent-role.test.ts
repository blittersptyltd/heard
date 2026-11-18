import { describe, expect, it } from 'vitest'
import { visibleInPeople } from './agent-role'
import { conversationAgentRole } from './client/agent-role'
import type { HeardClient } from '@heard/core'

const privateId = '@ai.hm_cddafebcbabb0f8c0614:heard.test'
const assistant = '@agent.owner.writer:heard.test'
const social = '@ai.public:heard.test'
const legacy = '@ai.old_private:heard.test'
const publicIds = new Set([social, privateId, legacy, assistant])
describe('People discovery', () => {
  it('excludes private and assistant identities even with a stale public listing', () => {
    for (const id of [privateId, assistant, legacy])
      expect(visibleInPeople(id, publicIds, new Set([legacy]))).toBe(false)
    expect(visibleInPeople(social, publicIds, new Set([legacy]))).toBe(true)
  })
  it('requires public listing evidence for raw AI directory results, but preserves people', () => {
    expect(visibleInPeople(social, new Set(), new Set())).toBe(false)
    expect(visibleInPeople('@human:heard.test', new Set(), new Set())).toBe(true)
  })
})
function client(
  userId: string,
  { encrypted = true, owner = '@owner:heard.test', sender = userId, channel = false } = {},
) {
  const state: Record<string, object> = {
    'au.heard.management': { version: 1, owner },
    'm.room.join_rules': { join_rule: 'invite' },
    ...(channel ? { 'au.heard.management.channel': { conversationId: '!other' } } : {}),
  }
  return {
    matrix: {
      getUserId: () => '@owner:heard.test',
      getRooms: () => [
        {
          roomId: '!private',
          getMyMembership: () => 'join',
          hasEncryptionStateEvent: () => encrypted,
          currentState: {
            getStateEvents: (type: string) =>
              state[type] ? { getContent: () => state[type], getSender: () => sender } : null,
          },
          getMembers: () => [
            { userId: '@owner:heard.test', membership: 'join' },
            { userId, membership: 'join' },
          ],
        },
      ],
    },
  } as unknown as HeardClient
}
describe('chat roles use verified management rooms', () => {
  it('keeps private task chat and public social chat distinct', () => {
    expect(conversationAgentRole(client(legacy), '!private', legacy)).toEqual({
      role: 'private',
      privateChat: true,
    })
    expect(conversationAgentRole(null, '!dm', social)).toEqual({
      role: 'social',
      privateChat: false,
    })
    expect(conversationAgentRole(null, '!dm', privateId)).toEqual({
      role: 'private',
      privateChat: false,
    })
  })
  it('never treats an ordinary DM or an unverified room as assistant task authority', () => {
    expect(conversationAgentRole(client(assistant), '!private', assistant)).toEqual({
      role: 'assistant',
      privateChat: true,
    })
    for (const heard of [
      client(assistant, { encrypted: false }),
      client(assistant, { owner: '@other:heard.test' }),
      client(assistant, { sender: '@owner:heard.test' }),
      client(assistant, { channel: true }),
    ])
      expect(conversationAgentRole(heard, '!private', assistant)).toEqual({
        role: 'assistant',
        privateChat: false,
      })
    expect(conversationAgentRole(client(assistant), '!social', assistant)?.privateChat).toBe(false)
    expect(conversationAgentRole(null, '!dm', '@human:heard.test')).toBeNull()
  })
})
