import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EmojiPicker } from './emoji-picker'

describe('EmojiPicker', () => {
  it('renders a closed, quiet 44px "Add emoji" button', () => {
    const html = renderToStaticMarkup(
      createElement(EmojiPicker, { target: { current: null }, value: '', onChange: () => {} }),
    )
    expect(html).toContain('aria-label="Add emoji"')
    expect(html).toContain('aria-haspopup="dialog"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('h-11 w-11')
    expect(html).not.toContain('role="dialog"')
  })
})
