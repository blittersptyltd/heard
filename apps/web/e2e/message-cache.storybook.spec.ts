import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'

test('native browser storage restores only ciphertext without moving the live cursor', async ({
  page,
}) => {
  await page.goto('/iframe.html?id=heard-messenger--history-recovery&viewMode=story')
  const moduleUrl = `/@fs/${resolve('../../packages/core/src/history-cache.ts')}`
  const result = await page.evaluate(async (url) => {
    const cache = await import(/* @vite-ignore */ url)
    const event = {
      isEncrypted: () => true,
      isRedacted: () => false,
      isDecryptionFailure: () => false,
      getType: () => 'm.room.message',
      getId: () => '$cached',
      getSender: () => '@test:localhost',
      getTs: () => 1,
      getWireContent: () => ({ algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'test-ciphertext' }),
      getContent: () => ({ body: 'PRIVATE TEST BODY' }),
    }
    const client = {
      getHomeserverUrl: () => 'https://test.invalid',
      getUserId: () => '@test:localhost',
      getDeviceId: () => 'device',
      getEventMapper: () => (wire: unknown) => wire,
    }
    const room = {
      roomId: '!test:localhost',
      getLiveTimeline: () => ({ getEvents: () => [event] }),
    }
    await cache.clearHistoryCache()
    await cache.saveHistoryCache(client, room)
    const fresh = {
      roomId: room.roomId,
      oldState: { paginationToken: 'unchanged' },
      getLiveTimeline: () => ({ getEvents: () => [] }),
    }
    const count = await cache.restoreHistoryCache(client, fresh)
    const data = JSON.stringify(cache.cachedHistoryEvents(fresh))
    await cache.clearHistoryCache()
    return { count, data, cursor: fresh.oldState.paginationToken }
  }, moduleUrl)
  expect(result.count).toBe(1)
  expect(result.data).toContain('test-ciphertext')
  expect(result.data).not.toContain('PRIVATE TEST BODY')
  expect(result.cursor).toBe('unchanged')
})
