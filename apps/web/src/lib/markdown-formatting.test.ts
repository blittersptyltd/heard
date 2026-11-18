import { describe, expect, it } from 'vitest'
import { hasMarkdownFormatting } from './markdown-formatting'

describe('post Markdown toggle', () => {
  it('recognizes supported formatting, including tables and reference links', () => {
    for (const text of [
      '# Heading',
      '**bold**',
      '*italic*',
      '~~removed~~',
      '`code`',
      '```js\nx\n```',
      '> Quote',
      '- List',
      '1. List',
      '| A | B |\n| - | - |\n| 1 | 2 |',
      '---',
      '[Notes](https://example.com)',
      '[Notes][id]\n\n[id]: https://example.com',
    ]) {
      expect(hasMarkdownFormatting(text), text).toBe(true)
    }
  })
  it('keeps the toggle hidden for plain text, punctuation, escaped syntax and bare URLs', () => {
    for (const text of [
      '',
      'A normal post.\n\nAnother paragraph.',
      'https://example.com/page',
      'www.example.com',
      '2 * 3 = 6',
      'my_file_name',
      '\\*literal stars\\*',
      '<b>HTML is not supported</b>',
    ]) {
      expect(hasMarkdownFormatting(text), text).toBe(false)
    }
  })
})
