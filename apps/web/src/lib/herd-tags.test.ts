import { describe, expect, it } from 'vitest'
import { herdTagsSchema } from './herd-tags'
import { directoryInput } from './server/group-directory'

describe('community tags', () => {
  it('normalizes case, hashes, Unicode width and spacing before deduplication', () => {
    expect(herdTagsSchema.parse([' #ＡＩ ', 'ai', 'Local   Models', 'C++'])).toEqual([
      'ai',
      'local models',
      'c++',
    ])
  })
  it('rejects empty, oversized and excessive tags', () => {
    for (const tags of [
      ['# '],
      ['x'.repeat(41)],
      Array.from({ length: 13 }, (_, i) => `tag ${i}`),
      [null],
    ]) {
      expect(herdTagsSchema.safeParse(tags).success).toBe(false)
    }
  })
  it('distinguishes legacy clients omitting tags from explicitly removing all tags', () => {
    const entry = {
      roomId: '!x:local',
      name: 'Local AI',
      description: '',
      imageMxc: null,
      listed: true,
      joinMode: 'open',
    }
    expect(directoryInput.parse(entry).tags).toBeUndefined()
    expect(directoryInput.parse({ ...entry, tags: [] }).tags).toEqual([])
  })
})
