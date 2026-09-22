'use client'

import type { Attachment, HeardClient } from '@heard/core'
import { AttachmentImage } from '@/components/attachment-image'
import { ImageCarousel } from '@/components/image-carousel'

/** Photos on a post. One image is full width. Two or more are a carousel. */
export function PostImages({ heard, images }: { heard: HeardClient; images: Attachment[] }) {
  if (images.length === 0) return null
  const several = images.length > 1
  return (
    <ImageCarousel>
      {images.map((image, i) => (
        <AttachmentImage
          key={image.file?.url ?? image.url ?? i}
          heard={heard}
          attachment={image}
          alt={several ? `Photo ${i + 1} of ${images.length}` : ''}
          fit={several ? 'contain' : 'cover'}
        />
      ))}
    </ImageCarousel>
  )
}
