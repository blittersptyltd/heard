import { expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
type MatrixClient = HeardClient['matrix']
import { localAccountTypes, saveAccountType } from './profile-account'
import { ACCOUNT_TYPE_EVENT } from '../account-type'

function profile(owner = '@river:test', sender = owner, kind = 'automated') {
  const room = {
    currentState: {
      getStateEvents: (type: string) => ({
        getSender: () => (type === ACCOUNT_TYPE_EVENT ? sender : owner),
        getContent: () => ({ kind: type === ACCOUNT_TYPE_EVENT ? kind : 'profile' }),
      }),
    },
  }
  return {
    getRoom: () => room,
    getRooms: () => [room],
    getUserId: () => owner,
    sendStateEvent: vi.fn(),
  } as unknown as MatrixClient
}
it('discloses only a validated owner declaration in the account state', async () => {
  const client = profile()
  expect(localAccountTypes(client).get('@river:test')).toBe('automated')
  await saveAccountType(client, 'room', 'automated')
  expect(client.sendStateEvent).not.toHaveBeenCalled()
  await saveAccountType(client, 'room', 'organisation')
  expect(client.sendStateEvent).toHaveBeenCalledWith(
    'room',
    ACCOUNT_TYPE_EVENT,
    { kind: 'organisation' },
    '',
  )
  await saveAccountType(client, 'room')
  expect(client.sendStateEvent).toHaveBeenLastCalledWith(
    'room',
    ACCOUNT_TYPE_EVENT,
    { kind: 'person' },
    '',
  )
  expect(
    localAccountTypes(profile('@river:test', '@other:test')).get('@river:test'),
  ).toBeUndefined()
  expect(
    localAccountTypes(profile('@river:test', '@river:test', 'ai')).get('@river:test'),
  ).toBeUndefined()
})
it('never lets an agent or another member change the owner label', async () => {
  const client = profile()
  client.getUserId = () => '@other:test'
  for (const actor of [client, profile('@ai.summer:test')]) {
    await expect(saveAccountType(actor, 'room', 'group')).rejects.toThrow()
    expect(actor.sendStateEvent).not.toHaveBeenCalled()
  }
})
