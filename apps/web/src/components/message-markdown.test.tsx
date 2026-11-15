import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FormattedMessage, messageMarkdownUrl } from './message-markdown'
const render = (text: string) => renderToStaticMarkup(createElement(FormattedMessage, { text }))

describe('agent message Markdown', () => {
  it('renders headings, emphasis, lists, quotes, tables and literal code', () => {
    const html = render(
      '# Update\n\n**Ready** and *waiting*.\n\n- One\n- Two\n\n> Quoted reply\n\n| Item | State |\n| --- | --- |\n| Job | Done |\n\n```sh\necho "<b>literal</b>"\n```',
    )
    for (const tag of [
      'h3',
      'strong',
      'em',
      'ul',
      'li',
      'blockquote',
      'table',
      'th',
      'td',
      'pre',
      'code',
    ])
      expect(html).toContain(`<${tag}`)
    expect(html).toContain('&lt;b&gt;literal&lt;/b&gt;')
    expect(html).not.toContain('**Ready**')
  })
  it('does not execute HTML or embed remote images, even in encrypted message bodies', () => {
    const html = render(
      '<script>alert(1)</script>\n\n<img src="https://tracker.test/pixel" onerror="alert(2)">\n\n![Reference](https://image.test/photo.png)\n\n[Unsafe](javascript:alert%281%29)\n\n[Safe](https://example.com/page)',
    )
    expect(html).not.toMatch(/<script|<img|onerror|javascript:/)
    expect(html).toContain('href="https://image.test/photo.png"')
    expect(html).toContain('href="https://example.com/page"')
    expect(html).toContain('noopener noreferrer nofollow ugc')
    expect(html).toContain('Unsafe')
  })
  it('allows only explicit HTTP(S) navigation', () => {
    for (const value of [
      'javascript:alert(1)',
      'data:text/html,test',
      '//tracker.test',
      '/settings',
      'file:///secret',
      'mailto:a@test',
      'https://',
      'java\nscript:alert(1)',
    ])
      expect(messageMarkdownUrl(value)).toBeUndefined()
    expect(messageMarkdownUrl('https://example.com/path?q=1')).toBe('https://example.com/path?q=1')
  })
})
