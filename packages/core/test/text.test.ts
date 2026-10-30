import { describe, expect, it } from 'vitest'
import { graphemeCount, graphemes, previewText, truncateGraphemes } from '../src/text.js'

const family = '👩‍👩‍👧' // ZWJ sequence, 8 UTF-16 units
const thumb = '👍🏽' // emoji + skin tone modifier
const flag = '🇦🇺' // regional indicator pair

describe('grapheme-safe text', () => {
  it('counts what a person sees, not UTF-16 units', () => {
    expect(family.length).toBe(8)
    expect(graphemeCount(`hi ${family}${thumb}${flag}`)).toBe(6)
    expect(graphemes(`a${family}b`)).toEqual(['a', family, 'b'])
  })
  it('never splits surrogate pairs, modifiers or ZWJ sequences', () => {
    for (const emoji of [family, thumb, flag, '😀', '❤️']) {
      for (let max = 0; max < 6; max++) {
        const cut = truncateGraphemes(`ab${emoji}${emoji}cd`, max)
        expect(`ab${emoji}${emoji}cd`.startsWith(cut)).toBe(true)
        // No lone surrogates and every emoji is whole.
        expect(cut).not.toMatch(
          /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/,
        )
        expect(cut.split(emoji).join('')).not.toMatch(
          /\u200D|\uFE0F|\p{Emoji_Modifier}|\p{Regional_Indicator}/u,
        )
      }
    }
    expect(truncateGraphemes(`ok ${family}!`, 4)).toBe(`ok ${family}`)
  })
  it('adds an ellipsis only when something was cut', () => {
    expect(previewText('Hello 👋', 7)).toBe('Hello 👋')
    expect(previewText('Hello 👋 world', 7)).toBe('Hello 👋…')
    expect(previewText('Hello 👋', 6)).toBe('Hello…')
  })
})
