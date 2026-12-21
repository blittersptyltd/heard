import type { MatrixClient } from 'matrix-bot-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import { installMatrixDeviceRefresh } from '../src/matrix-device-refresh.js'

function fixture() {
  const members = vi.fn(async () => ['@member:test'])
  const update = vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined)
  const encrypt = vi.fn(async () => 'encrypted')
  const crypto = {
    encryptRoomEvent:
      vi.fn<(room: string, type: string, content: unknown) => Promise<string>>(encrypt),
    decryptRoomEvent: vi
      .fn<(event: unknown, room: string) => Promise<{ sender: string }>>()
      .mockResolvedValue({ sender: '@member:test' }),
    updateSyncData: update,
  }
  installMatrixDeviceRefresh({ crypto, getJoinedRoomMembers: members } as unknown as MatrixClient)
  const send = () => crypto.encryptRoomEvent('!room:test', 'm.room.message', {})
  const receive = () =>
    crypto.decryptRoomEvent({ content: { sender_key: 'new-device' } }, '!room:test')
  return { send, receive, update, encrypt, members, crypto }
}

afterEach(() => vi.useRealTimers())
it('coalesces concurrent checks, refreshes a new device and periodically checks silent devices', async () => {
  vi.useFakeTimers()
  const f = fixture()
  await f.crypto.updateSyncData([], { signed_curve25519: 20 }, ['signed_curve25519'], [], [])
  await Promise.all([f.send(), f.send()])
  expect(f.members).toHaveBeenCalledTimes(1)
  expect(f.update).toHaveBeenLastCalledWith([], {}, ['signed_curve25519'], ['@member:test'], [])
  await f.receive()
  await f.send()
  await f.receive()
  await f.send()
  expect(f.members).toHaveBeenCalledTimes(2)
  vi.advanceTimersByTime(300_001)
  await f.send()
  expect(f.members).toHaveBeenCalledTimes(3)
  expect(f.encrypt).toHaveBeenCalledTimes(5)
})
it('retries an unsuccessful lookup before releasing ciphertext', async () => {
  const f = fixture()
  f.update.mockRejectedValueOnce(new Error('directory unavailable'))
  await expect(f.send()).rejects.toThrow('directory unavailable')
  expect(f.encrypt).not.toHaveBeenCalled()
  await f.send()
  expect(f.encrypt).toHaveBeenCalledOnce()
})
