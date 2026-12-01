import { expect, it } from 'vitest'
import { controlRoomOwner } from './agent-connector'
const event = (type: string, content: Record<string, unknown>, state_key = '') => ({
  type,
  content,
  state_key,
})
const state = [
  event('au.heard.management', { version: 1, owner: '@owner:test' }),
  event('m.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' }),
  event('m.room.join_rules', { join_rule: 'invite' }),
  event('m.room.history_visibility', { history_visibility: 'joined' }),
  event('m.room.member', { membership: 'join' }, '@owner:test'),
  event('m.room.member', { membership: 'join' }, '@agent:test'),
]
it('discovers the manager from a private joined management room', () => {
  expect(controlRoomOwner(state, '@agent:test')).toBe('@owner:test')
})
it('does not accept another authenticated account as this connector', () => {
  expect(controlRoomOwner(state, '@someone:test')).toBeNull()
})
it.each([
  'm.room.encryption',
  'au.heard.management',
  'm.room.join_rules',
  'm.room.history_visibility',
])('rejects missing %s', (type) => {
  expect(
    controlRoomOwner(
      state.filter((e) => e.type !== type),
      '@agent:test',
    ),
  ).toBeNull()
})
it('rejects additional participants and pending manager invites', () => {
  expect(
    controlRoomOwner(
      [...state, event('m.room.member', { membership: 'invite' }, '@other:test')],
      '@agent:test',
    ),
  ).toBeNull()
  expect(
    controlRoomOwner(
      state.map((e) =>
        e.state_key === '@owner:test' ? { ...e, content: { membership: 'invite' } } : e,
      ),
      '@agent:test',
    ),
  ).toBeNull()
})
