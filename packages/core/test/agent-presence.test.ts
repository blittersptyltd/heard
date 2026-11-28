import { EventEmitter } from 'node:events'
import { ClientEvent, UserEvent, type MatrixClient } from 'matrix-js-sdk'
import { expect, it, vi } from 'vitest'
import { reportedAgentPresence, watchAgentPresence } from '../src/agents.js'

it('requires an explicit presence event and a synced client', () => {
  let sync = 'SYNCING'
  let presence: string | undefined
  const client = {
    getSyncState: () => sync,
    getUser: () => ({
      presence: 'offline',
      events: {
        presence: presence && { getContent: () => ({ presence }) },
      },
    }),
  } as unknown as MatrixClient
  const status = () => reportedAgentPresence(client, '@ai.summer:heard.test')
  expect(status()).toBe('unknown')
  presence = 'offline'
  expect(status()).toBe('offline')
  presence = 'online'
  expect(status()).toBe('online')
  sync = 'RECONNECTING'
  expect(status()).toBe('unknown')
})

it('shares the Matrix listeners until the last avatar unmounts', () => {
  const events = new EventEmitter()
  const client = events as unknown as MatrixClient
  const refresh = vi.fn()
  const first = watchAgentPresence(client, refresh)
  const second = watchAgentPresence(client, vi.fn())
  expect(events.listenerCount(UserEvent.LastPresenceTs)).toBe(1)
  events.emit(UserEvent.LastPresenceTs)
  expect(refresh).toHaveBeenCalledOnce()
  first()
  expect(events.listenerCount(ClientEvent.Sync)).toBe(1)
  second()
  expect(events.listenerCount(ClientEvent.Sync)).toBe(0)
  expect(events.listenerCount(UserEvent.LastPresenceTs)).toBe(0)
})
