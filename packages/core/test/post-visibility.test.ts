import { EventEmitter } from 'node:events'
import { ClientEvent, MatrixEvent, type MatrixClient } from 'matrix-js-sdk'
import { expect, it, vi } from 'vitest'
import {
  POST_VISIBILITY_ACCOUNT_DATA,
  SENSITIVE_MEDIA_ACCOUNT_DATA,
  sensitiveMediaCovered,
  setSensitiveMediaCovered,
  contentWarningsEnabled,
  setContentWarningsEnabled,
  watchPostVisibility,
} from '../src/post-visibility.js'

function account(initial?: unknown) {
  const events = new EventEmitter()
  const values = new Map<string, unknown>([
    [POST_VISIBILITY_ACCOUNT_DATA, initial],
    [SENSITIVE_MEDIA_ACCOUNT_DATA, initial],
  ])
  const client = Object.assign(events, {
    getAccountData: (type: string) =>
      values.get(type) !== undefined ? { getContent: () => values.get(type) } : undefined,
    setAccountData: async (type: string, value: object) => {
      values.set(type, value)
      events.emit(ClientEvent.AccountData, new MatrixEvent({ type, content: value }))
    },
  }) as unknown as MatrixClient
  return { client, events }
}

it('covers posts unless the reader explicitly chose false', () => {
  for (const initial of [
    undefined,
    null,
    {},
    { contentWarnings: 'false' },
    { contentWarnings: 0 },
  ]) {
    expect(contentWarningsEnabled(account(initial).client)).toBe(true)
  }
})

it('updates only the chosen account and unsubscribes from changes', async () => {
  const { client, events } = account()
  const other = account()
  const notify = vi.fn()
  const stop = watchPostVisibility(client, notify)
  events.emit(ClientEvent.AccountData, new MatrixEvent({ type: 'au.heard.notifications' }))
  expect(notify).not.toHaveBeenCalled()
  await setContentWarningsEnabled(client, false)
  expect(contentWarningsEnabled(client)).toBe(false)
  expect(contentWarningsEnabled(other.client)).toBe(true)
  expect(notify).toHaveBeenCalledOnce()
  stop()
  await setContentWarningsEnabled(client, true)
  expect(contentWarningsEnabled(client)).toBe(true)
  expect(notify).toHaveBeenCalledOnce()
})

it('defaults to covered and saves the two preferences independently', async () => {
  for (const initial of [undefined, {}, null, { covered: 0 }, { covered: 'false' }]) {
    expect(sensitiveMediaCovered(account(initial).client)).toBe(true)
  }
  const { client } = account()
  const notify = vi.fn()
  const stop = watchPostVisibility(client, notify)
  await setSensitiveMediaCovered(client, false)
  expect(notify).toHaveBeenCalledOnce()
  expect(contentWarningsEnabled(client)).toBe(true)
  expect(sensitiveMediaCovered(client)).toBe(false)
  await setContentWarningsEnabled(client, false)
  expect(sensitiveMediaCovered(client)).toBe(false)
  await setSensitiveMediaCovered(client, true)
  expect(contentWarningsEnabled(client)).toBe(false)
  expect(sensitiveMediaCovered(client)).toBe(true)
  stop()
})
