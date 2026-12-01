import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HeardClient } from '@heard/core'
import {
  ComposerLinkPreview,
  LinkedText,
  MessageLinkPreview,
  PostLinkPreview,
  PreviewCard,
} from './link-preview'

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

describe('post cards are sender-side only', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('renders a stored card and hides its URL from the text', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const html = renderToStaticMarkup(
      <PostLinkPreview heard={heard} body="Read this https://example.com/story" preview={preview}>
        {(text) => <p>{text}</p>}
      </PostLinkPreview>,
    )
    expect(html).toContain('A story 🌏')
    expect(html).toContain('<p>Read this</p>')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows a plain site link, never fetching, when the author sent no card', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const html = renderToStaticMarkup(
      createElement(PostLinkPreview, { heard, body: 'Old post https://example.com/story' }),
    )
    expect(html).not.toContain('data-testid="link-preview"')
    expect(html).toContain('example.com ↗')
    expect(fetch).not.toHaveBeenCalled()
  })
})

it('shows a YouTube play button without loading an iframe or third-party thumbnail', () => {
  const html = renderToStaticMarkup(
    <PreviewCard heard={heard} preview={{ ...preview, url: 'https://youtu.be/6kadyV1GkcE' }} />,
  )
  expect(html).toContain('Play video: A story')
  expect(html).not.toContain('Open on YouTube')
  expect(html).not.toContain('<iframe')
  expect(html).not.toContain('src="https://')
})
it('lets an older YouTube post play without fetching a preview', () => {
  const html = renderToStaticMarkup(
    <PostLinkPreview heard={heard} body="https://youtu.be/6kadyV1GkcE" />,
  )
  expect(html).toContain('Play video: YouTube video')
  expect(html).not.toContain('<iframe')
})
it('does not start playback in the composer', () => {
  const html = renderToStaticMarkup(
    <PreviewCard
      heard={heard}
      preview={{ ...preview, url: 'https://youtu.be/6kadyV1GkcE' }}
      variant="composer"
    />,
  )
  expect(html).not.toContain('Play video')
  expect(html).toContain('href="https://youtu.be/')
})
