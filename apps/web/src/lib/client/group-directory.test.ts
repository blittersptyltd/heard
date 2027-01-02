import { describe, expect, it } from 'vitest'
import { discoverEntries, type DirectoryEntry } from './group-directory'

const entry = (roomId: string, name: string): DirectoryEntry => ({
  roomId,
  name,
  description: '',
  imageMxc: null,
  listed: true,
  joinMode: 'approval',
})

describe('Discover communities', () => {
  const entries = [
    entry('!joined:x', 'Mountain Bikers'),
    entry('!invited:x', 'Invited'),
    entry('!knocked:x', 'Requested'),
    entry('!banned:x', 'Banned'),
    entry('!left:x', 'Left'),
    entry('!new:x', 'New to me'),
  ]
  const membership: Record<string, string> = {
    '!joined:x': 'join',
    '!invited:x': 'invite',
    '!knocked:x': 'knock',
    '!banned:x': 'ban',
    '!left:x': 'leave',
  }

  it('leaves out communities you are in, invited to or banned from, and marks requests', () => {
    expect(discoverEntries(entries, (id) => membership[id])).toEqual([
      { ...entries[2], requested: true },
      { ...entries[4], requested: false },
      { ...entries[5], requested: false },
    ])
  })

  it('keeps everything for someone who is in none of them', () => {
    expect(discoverEntries(entries, () => undefined).map((e) => e.name)).toEqual(
      entries.map((e) => e.name),
    )
  })
})
