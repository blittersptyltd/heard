import { describe, expect, it } from 'vitest'
import { attachable, rejectedFilesMessage, splitAttachable } from './file-drop'

const file = (name: string, type: string) => new File(['x'], name, { type })

describe('file drop', () => {
  const photo = file('a.png', 'image/png')
  const video = file('b.mp4', 'video/mp4')
  const pdf = file('c.pdf', 'application/pdf')

  it('messages take photos and videos; comments take photos only', () => {
    expect(attachable(photo, 'media')).toBe(true)
    expect(attachable(video, 'media')).toBe(true)
    expect(attachable(pdf, 'media')).toBe(false)
    expect(attachable(photo, 'image')).toBe(true)
    expect(attachable(video, 'image')).toBe(false)
  })

  it('splits a mixed drop and explains what was left out', () => {
    expect(splitAttachable([photo, pdf, video], 'media')).toEqual({
      accepted: [photo, video],
      rejected: [pdf],
    })
    expect(splitAttachable([photo, video], 'image')).toEqual({
      accepted: [photo],
      rejected: [video],
    })
    expect(rejectedFilesMessage('media')).toBe('Only photos and videos can be attached.')
    expect(rejectedFilesMessage('image')).toBe('Only photos can be attached here.')
  })
})
