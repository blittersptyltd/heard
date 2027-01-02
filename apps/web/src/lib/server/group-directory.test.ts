import { describe, it, expect } from 'vitest'
import {
  saveDirectory,
  readDirectory,
  directoryInput,
  type DirectoryDeps,
  type DirectoryEntry,
} from './group-directory'

describe.each(['!room:local', '!' + 'a'.repeat(43)])('group directory for %s', (roomId) => {
  const entry: DirectoryEntry = {
    roomId,
    name: 'Friends',
    description: 'Our people',
    imageMxc: null,
    listed: false,
    joinMode: 'approval',
  }
  function deps(): DirectoryDeps {
    return {
      creator: async () => '@owner:local',
      save: async () => {},
      read: async () => entry,
      search: async () => [],
    }
  }
  it('only the creator can publish or change a listing', async () => {
    await expect(
      saveDirectory(deps(), '@stranger:local', { ...entry, listed: true }),
    ).rejects.toThrow('Only the community creator')
    await expect(
      saveDirectory(deps(), '@owner:local', { ...entry, name: ' Friends ', listed: true }),
    ).resolves.toMatchObject({ name: 'Friends', listed: true })
  })
  it('does not disclose private listings to a nonowner, even by known id', async () => {
    expect(await readDirectory(deps(), '@stranger:local', entry.roomId)).toBeNull()
    expect(await readDirectory(deps(), '@owner:local', entry.roomId)).toEqual(entry)
    const publicDeps = { ...deps(), read: async () => ({ ...entry, listed: true }) }
    expect(await readDirectory(publicDeps, '@stranger:local', entry.roomId)).toMatchObject({
      listed: true,
    })
  })
  it('validates length, membership mode and image URLs at the boundary', () => {
    for (const patch of [
      { name: ' ' },
      { description: 'x'.repeat(1001) },
      { imageMxc: 'javascript:alert(1)' },
      { joinMode: 'world-readable' },
      { roomId: 'other' },
    ]) {
      expect(directoryInput.safeParse({ ...entry, ...patch }).success).toBe(false)
    }
  })
})
