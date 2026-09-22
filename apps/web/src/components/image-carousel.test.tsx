import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Attachment, HeardClient } from '@heard/core'
import { ImageCarousel, indexFromScroll } from '@/components/image-carousel'
import { PostImages } from '@/components/post-images'

function photo(url: string): Attachment {
  return { url, info: { mimetype: 'image/jpeg', size: 12, w: 4, h: 5 } }
}

describe('indexFromScroll', () => {
  it('maps a swipe to a slide and stays inside the list', () => {
    expect(indexFromScroll(0, 100, 3)).toBe(0)
    expect(indexFromScroll(100, 100, 3)).toBe(1)
    expect(indexFromScroll(250, 100, 3)).toBe(2)
    expect(indexFromScroll(-20, 100, 3)).toBe(0)
    expect(indexFromScroll(0, 0, 3)).toBe(0)
  })
})

describe('ImageCarousel', () => {
  it('keeps a single image full width without carousel controls', () => {
    const html = renderToStaticMarkup(
      createElement(ImageCarousel, null, createElement('img', { alt: 'one', src: 'a' })),
    )
    expect(html).toContain('data-testid="post-images"')
    expect(html).not.toContain('data-carousel')
    expect(html).not.toContain('image-carousel-next')
    expect(html).not.toContain('image-carousel-dot')
    expect(html).toContain('<img')
  })

  it('renders a snap carousel with dots, a counter, and controls when there are several images', () => {
    const html = renderToStaticMarkup(
      createElement(
        ImageCarousel,
        null,
        createElement('img', { alt: '1', src: 'a' }),
        createElement('img', { alt: '2', src: 'b' }),
        createElement('img', { alt: '3', src: 'c' }),
      ),
    )
    expect(html).toContain('data-testid="post-images"')
    expect(html).toContain('data-carousel="true"')
    expect(html).toContain('data-testid="image-carousel"')
    expect(html).toContain('snap-x')
    expect(html.match(/data-testid="image-carousel-slide"/g)).toHaveLength(3)
    expect(html.match(/data-testid="image-carousel-dot"/g)).toHaveLength(3)
    expect(html).toContain('data-testid="image-carousel-prev"')
    expect(html).toContain('data-testid="image-carousel-next"')
    expect(html).toContain('Previous photo')
    expect(html).toContain('Next photo')
    expect(html).toContain('1 / 3')
    expect(html.match(/<img /g)).toHaveLength(3)
    expect(html).toContain('disabled=""')
  })
})

describe('PostImages', () => {
  const heard = {} as HeardClient

  it('renders one attachment without a carousel and several as a carousel', () => {
    const one = renderToStaticMarkup(
      createElement(PostImages, { heard, images: [photo('mxc://a')] }),
    )
    expect(one).toContain('data-testid="post-images"')
    expect(one).toContain('data-testid="attachment-loading"')
    expect(one).not.toContain('image-carousel')

    const many = renderToStaticMarkup(
      createElement(PostImages, { heard, images: [photo('mxc://a'), photo('mxc://b')] }),
    )
    expect(many).toContain('data-testid="image-carousel"')
    expect(many.match(/data-testid="image-carousel-slide"/g)).toHaveLength(2)
    expect(many.match(/data-testid="attachment-loading"/g)).toHaveLength(2)
    expect(many).toContain('1 / 2')
  })
})
