import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Attachment, HeardClient } from '@heard/core'
import { ImageCarousel, indexFromScroll, swipeStep } from '@/components/image-carousel'
import { PhotoGalleryViewer, PostImages, stepPhoto } from '@/components/post-images'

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

describe('enlarged photo viewer', () => {
  const heard = {} as HeardClient
  const images = [photo('mxc://a'), photo('mxc://b'), photo('mxc://c')]

  it('steps without wrapping and recognises horizontal swipes only', () => {
    expect(stepPhoto(0, 1, 3)).toBe(1)
    expect(stepPhoto(2, 1, 3)).toBe(2)
    expect(stepPhoto(0, -1, 3)).toBe(0)
    expect(stepPhoto(1, -1, 3)).toBe(0)
    expect(swipeStep(-80, 5)).toBe(1)
    expect(swipeStep(80, 5)).toBe(-1)
    expect(swipeStep(30, 0)).toBe(0)
    expect(swipeStep(-80, 70)).toBe(0)
  })

  it('shows previous/next and a counter for several photos, opening on the tapped one', () => {
    const html = renderToStaticMarkup(
      createElement(PhotoGalleryViewer, {
        heard,
        images,
        index: 1,
        onIndex: () => {},
        onClose: () => {},
      }),
    )
    expect(html).toContain('data-testid="photo-viewer-prev"')
    expect(html).toContain('data-testid="photo-viewer-next"')
    expect(html).toContain('Previous photo')
    expect(html).toContain('Next photo')
    expect(html).toContain('2 / 3')
    const navigation = html.match(/<button[^>]*data-testid="photo-viewer-(?:prev|next)"[^>]*>/g)
    expect(navigation).toHaveLength(2)
    expect(navigation!.every((button) => !button.includes('disabled'))).toBe(true)
  })

  it('hides the control at each end and shows none for a single photo', () => {
    const first = renderToStaticMarkup(
      createElement(PhotoGalleryViewer, {
        heard,
        images,
        index: 0,
        onIndex: () => {},
        onClose: () => {},
      }),
    )
    expect(first).toMatch(
      /disabled=""[^>]*data-testid="photo-viewer-prev"|data-testid="photo-viewer-prev"[^>]*disabled=""/,
    )
    expect(first).toContain('1 / 3')
    const last = renderToStaticMarkup(
      createElement(PhotoGalleryViewer, {
        heard,
        images,
        index: 2,
        onIndex: () => {},
        onClose: () => {},
      }),
    )
    expect(last).toMatch(
      /data-testid="photo-viewer-next"[^>]*disabled=""|disabled=""[^>]*data-testid="photo-viewer-next"/,
    )
    const single = renderToStaticMarkup(
      createElement(PhotoGalleryViewer, {
        heard,
        images: [photo('mxc://a')],
        index: 0,
        onIndex: () => {},
        onClose: () => {},
      }),
    )
    expect(single).not.toContain('photo-viewer-prev')
    expect(single).not.toContain('photo-viewer-count')
    expect(single).toContain('Close photo')
  })
})
