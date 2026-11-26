import { describe, expect, it } from 'vitest'
import type { Attachment } from '@heard/core'
import { needsOriginalImage } from './image-resolution'
const photo: Attachment = {
  url: 'mxc://test/original',
  info: { mimetype: 'image/png', size: 10, w: 1200, h: 2400 },
  thumbnail: {
    url: 'mxc://test/preview',
    info: { mimetype: 'image/png', size: 1, w: 200, h: 400 },
  },
}
describe('image resolution selection', () => {
  it('uses animated GIF originals even when a still thumbnail is large enough', () => {
    expect(
      needsOriginalImage(
        { ...photo, info: { ...photo.info, mimetype: 'image/gif' } },
        { width: 100, height: 200, dpr: 1 },
        'cover',
      ),
    ).toBe(true)
  })
  it('upgrades narrow portrait previews at card and detail sizes', () => {
    expect(needsOriginalImage(photo, { width: 340, height: 680, dpr: 1 }, 'cover')).toBe(true)
    expect(needsOriginalImage(photo, { width: 600, height: 1200, dpr: 1 }, 'cover')).toBe(true)
  })
  it('accounts for screen density without enlarging sufficient previews', () => {
    expect(needsOriginalImage(photo, { width: 150, height: 300, dpr: 1 }, 'cover')).toBe(false)
    expect(needsOriginalImage(photo, { width: 150, height: 300, dpr: 2 }, 'cover')).toBe(true)
  })
  it('uses the actual contained picture rather than its letterbox width', () => {
    expect(needsOriginalImage(photo, { width: 600, height: 300, dpr: 1 }, 'contain')).toBe(false)
    expect(needsOriginalImage(photo, { width: 600, height: 300, dpr: 2 }, 'contain')).toBe(true)
    expect(needsOriginalImage(photo, { width: 600, height: 300, dpr: 1 }, 'cover')).toBe(true)
  })
  it('does not upgrade when the original has no additional detail', () => {
    expect(
      needsOriginalImage(
        { ...photo, info: photo.thumbnail!.info },
        { width: 600, height: 1200, dpr: 2 },
        'cover',
      ),
    ).toBe(false)
  })
  it('handles missing dimensions and thumbnails', () => {
    expect(
      needsOriginalImage(
        { ...photo, thumbnail: undefined },
        { width: 600, height: 1200, dpr: 2 },
        'cover',
      ),
    ).toBe(false)
    expect(
      needsOriginalImage(
        { ...photo, thumbnail: { ...photo.thumbnail!, info: { mimetype: 'image/png', size: 1 } } },
        { width: 600, height: 1200, dpr: 2 },
        'cover',
      ),
    ).toBe(true)
  })
})
