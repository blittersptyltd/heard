/**
 * Text helpers that never split a user-perceived character. Emoji such as 👍🏽, 🇦🇺 or 👩‍👩‍👧 are
 * several UTF-16 code units (surrogate pairs, modifiers and zero-width joiners), so slicing by
 * `String.length` can leave half an emoji behind.
 */
const segmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null

/** The string split into grapheme clusters (falls back to code points without Intl.Segmenter). */
export function graphemes(text: string): string[] {
  return segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text)
}

/** How many characters a person sees. */
export function graphemeCount(text: string): number {
  return graphemes(text).length
}

/** At most `max` whole characters, so an emoji is either kept intact or dropped. */
export function truncateGraphemes(text: string, max: number): string {
  if (text.length <= max) return text
  return graphemes(text).slice(0, max).join('')
}

/** Whole characters only, at most `maxLength` UTF-16 code units (schema limits count units). */
export function clampGraphemes(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  let out = ''
  for (const part of graphemes(text)) {
    if (out.length + part.length > maxLength) break
    out += part
  }
  return out
}

/** Like `truncateGraphemes`, with an ellipsis when anything was cut. */
export function previewText(text: string, max: number): string {
  const cut = truncateGraphemes(text, max)
  return cut === text ? text : `${cut.trimEnd()}…`
}
