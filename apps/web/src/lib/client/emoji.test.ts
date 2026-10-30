import { describe, expect, it } from 'vitest'
import {
  EMOJI_CATEGORIES,
  RECENT_EMOJI_KEY,
  RECENT_EMOJI_LIMIT,
  insertAtSelection,
  readRecentEmoji,
  rememberEmoji,
} from './emoji'

function memory(initial?: string) {
  const data = new Map<string, string>(initial ? [[RECENT_EMOJI_KEY, initial]] : [])
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  }
}

describe('insertAtSelection', () => {
  it('inserts at the cursor and puts the cursor after the emoji', () => {
    expect(insertAtSelection('Hello world', 5, 5, ' 👋')).toEqual({
      value: 'Hello 👋 world',
      cursor: 8,
    })
  })
  it('replaces the selected text', () => {
    expect(insertAtSelection('I love it', 2, 6, '❤️')).toEqual({ value: 'I ❤️ it', cursor: 4 })
  })
  it('appends when the field has no known selection', () => {
    expect(insertAtSelection('Done', null, null, '✅')).toEqual({ value: 'Done✅', cursor: 5 })
  })
  it('keeps ZWJ sequences and existing emoji whole', () => {
    const family = '👨‍👩‍👧'
    const result = insertAtSelection(`a${family}b`, 1 + family.length, 1 + family.length, '🎉')!
    expect(result.value).toBe(`a${family}🎉b`)
    // A cursor reported between two surrogate halves snaps past the pair.
    expect(insertAtSelection('😀', 1, 1, '!')).toEqual({ value: '😀!', cursor: 3 })
  })
  it('refuses an insert that would pass the limit instead of half-inserting', () => {
    expect(insertAtSelection('abc', 3, 3, '😀', 4)).toBeNull()
    expect(insertAtSelection('abc', 3, 3, '😀', 5)).toEqual({ value: 'abc😀', cursor: 5 })
    // Replacing a selection frees room.
    expect(insertAtSelection('abcd', 2, 4, '😀', 4)).toEqual({ value: 'ab😀', cursor: 4 })
  })
  it('clamps out-of-range selections', () => {
    expect(insertAtSelection('hi', 9, 12, '!')).toEqual({ value: 'hi!', cursor: 3 })
    expect(insertAtSelection('hi', 1, 0, '!')).toEqual({ value: 'h!i', cursor: 2 })
  })
})

describe('recent emoji', () => {
  it('puts the newest first without duplicates and caps the list', () => {
    const store = memory()
    rememberEmoji('😀', store)
    rememberEmoji('👍', store)
    expect(rememberEmoji('😀', store)).toEqual(['😀', '👍'])
    for (const emoji of EMOJI_CATEGORIES[0]!.emoji) rememberEmoji(emoji, store)
    expect(readRecentEmoji(store)).toHaveLength(RECENT_EMOJI_LIMIT)
  })
  it('reads bad or missing data as empty', () => {
    expect(readRecentEmoji(memory('not json'))).toEqual([])
    expect(readRecentEmoji(memory('{"a":1}'))).toEqual([])
    expect(readRecentEmoji(memory('["😀", 3, null]'))).toEqual(['😀'])
    expect(readRecentEmoji(null)).toEqual([])
  })
  it('still returns the list when storage is full', () => {
    const store = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(rememberEmoji('🔥', store)).toEqual(['🔥'])
  })
})

describe('EMOJI_CATEGORIES', () => {
  it('has the five curated groups, each emoji once', () => {
    expect(EMOJI_CATEGORIES.map((c) => c.id)).toEqual([
      'smileys',
      'gestures',
      'hearts',
      'nature',
      'travel',
    ])
    const all = EMOJI_CATEGORIES.flatMap((c) => c.emoji)
    expect(new Set(all).size).toBe(all.length)
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const emoji of all) expect([...segmenter.segment(emoji)]).toHaveLength(1)
  })
})
