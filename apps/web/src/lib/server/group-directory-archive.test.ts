import { describe, expect, it, vi } from 'vitest'
import { archiveDirectory } from './group-directory'

describe('archiveDirectory (Delete herd)', () => {
  const roomId = '!herd:heardme.app'
  it('unlists the herd for its creator or a power-level-100 member', async () => {
    const unlist = vi.fn(async () => undefined)
    const mayDelete = vi.fn(async (_room: string, user: string) => user === '@brad:heardme.app')
    await expect(
      archiveDirectory({ mayDelete, unlist }, '@brad:heardme.app', { roomId }),
    ).resolves.toEqual({ roomId })
    expect(mayDelete).toHaveBeenCalledWith(roomId, '@brad:heardme.app')
    expect(unlist).toHaveBeenCalledWith(roomId)
  })
  it('refuses anyone else and changes nothing', async () => {
    const unlist = vi.fn(async () => undefined)
    await expect(
      archiveDirectory({ mayDelete: async () => false, unlist }, '@salem:heardme.app', { roomId }),
    ).rejects.toThrow('Only the herd creator')
    expect(unlist).not.toHaveBeenCalled()
  })
  it('rejects a malformed room id', async () => {
    const unlist = vi.fn(async () => undefined)
    await expect(
      archiveDirectory({ mayDelete: async () => true, unlist }, '@brad:heardme.app', {
        roomId: 'not-a-room',
      }),
    ).rejects.toThrow()
    expect(unlist).not.toHaveBeenCalled()
  })
})
