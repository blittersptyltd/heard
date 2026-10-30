import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { HeardClient } from '@heard/core'
import { ComposerLinkPreview, LinkedText, MessageLinkPreview, PreviewCard } from './link-preview'

const heard = {} as HeardClient
const preview = {
  url: 'https://example.com/story',
  title: 'A story 🌏',
  description: 'What happened next',
}
const noop = () => {}
const draft = (over: Partial<Parameters<typeof ComposerLinkPreview>[0]['draft']> = {}) => ({
  link: 'https://example.com/story',
  preview: null,
  loading: false,
  failed: false,
  dismiss: noop,
  ...over,
})

describe('link preview cards', () => {
  it('opens the shared link in a new tab without referrer, showing the real host', () => {
    const html = renderToStaticMarkup(createElement(MessageLinkPreview, { heard, preview }))
    expect(html).toContain('href="https://example.com/story"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer nofollow ugc"')
    expect(html).toContain('example.com')
    expect(html).toContain('A story 🌏')
    expect(html).toContain('link-preview-compact')
    expect(html).not.toContain('<img')
  })

  it('keeps the post card full size by default', () => {
    const html = renderToStaticMarkup(createElement(PreviewCard, { heard, preview }))
    expect(html).not.toContain('link-preview-compact')
  })
})

describe('composer preview', () => {
  it('renders nothing without a link', () => {
    expect(
      renderToStaticMarkup(
        createElement(ComposerLinkPreview, { heard, draft: draft({ link: undefined }) }),
      ),
    ).toBe('')
  })

  it('announces loading, then shows a dismissable card', () => {
    const loading = renderToStaticMarkup(
      createElement(ComposerLinkPreview, { heard, draft: draft({ loading: true }) }),
    )
    expect(loading).toContain('role="status"')
    expect(loading).toContain('Loading preview…')
    const ready = renderToStaticMarkup(
      createElement(ComposerLinkPreview, { heard, draft: draft({ preview }) }),
    )
    expect(ready).toContain('data-testid="composer-link-preview"')
    expect(ready).toContain('Remove preview')
    expect(ready).toContain('h-11 w-11')
  })

  it('explains a failed preview without blocking the message', () => {
    const html = renderToStaticMarkup(
      createElement(ComposerLinkPreview, { heard, draft: draft({ failed: true }) }),
    )
    expect(html).toContain('The link will be sent as text.')
  })
})

describe('LinkedText', () => {
  it('links explicit http(s) URLs only, leaving emoji and other text intact', () => {
    const html = renderToStaticMarkup(
      createElement(LinkedText, {
        text: 'see https://example.com/a😀 and javascript:alert(1) <b>',
      }),
    )
    expect(html).toContain('<a href="https://example.com/a"')
    expect(html).toContain('😀 and javascript:alert(1) &lt;b&gt;')
    expect(html.match(/<a /g)).toHaveLength(1)
  })

  it('returns plain text when there is no link', () => {
    expect(renderToStaticMarkup(createElement(LinkedText, { text: 'hi 👋🏽' }))).toBe('hi 👋🏽')
  })
})
