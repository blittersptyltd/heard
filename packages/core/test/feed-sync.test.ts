import { expect, it } from 'vitest'
import { SyncState } from 'matrix-js-sdk'
import { feedSyncState } from '../src/posts.js'

it('keeps restored posts pending until a live sync finishes catching up', () => {
  const snapshot = (state: SyncState, data: { fromCache?: boolean; catchingUp?: boolean } = {}) =>
    feedSyncState({ getSyncState: () => state, getSyncStateData: () => data })

  expect(snapshot(SyncState.Prepared, { fromCache: true })).toBe('checking')
  expect(snapshot(SyncState.Syncing, { catchingUp: true })).toBe('checking')
  expect(snapshot(SyncState.Syncing, { catchingUp: false })).toBe('live')
  expect(snapshot(SyncState.Reconnecting)).toBe('reconnecting')
  expect(snapshot(SyncState.Error)).toBe('reconnecting')
  expect(snapshot(SyncState.Catchup)).toBe('checking')
  expect(snapshot(SyncState.Syncing)).toBe('live')
  expect(snapshot(SyncState.Stopped)).toBe('stopped')
})
