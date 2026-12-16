import { EventEmitter } from 'node:events'
import { ClientEvent, MatrixEvent, type MatrixClient } from 'matrix-js-sdk'
import { expect, it, vi } from 'vitest'
import {
  POST_VISIBILITY_ACCOUNT_DATA,
  contentWarningsEnabled,
  setContentWarningsEnabled,
  watchPostVisibility,
} from '../src/post-visibility.js'

function account(initial?: unknown) {
  const events = new EventEmitter()
  let content = initial
  const client = Object.assign(events, {
    getAccountData: (type: string) =>
      type === POST_VISIBILITY_ACCOUNT_DATA && content !== undefined
        ? { getContent: () => content }
        : undefined,
    setAccountData: async (type: string, value: object) => {
      expect(type).toBe(POST_VISIBILITY_ACCOUNT_DATA)
      content = value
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
