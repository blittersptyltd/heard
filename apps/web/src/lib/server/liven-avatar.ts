import 'server-only'
import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { avatarCropPixels, type AvatarCrop } from '@heard/core/avatar-crop'
import { livenFeaturedImageSchema } from '@heard/core/liven-profile'

const FORMATS = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' } as const

/** Operates on already-authorized bytes, never URLs. Original bytes remain unchanged. */
export async function prepareLivenAvatar(bytes: Uint8Array, source: unknown, crop: AvatarCrop) {
  try {
    const image = livenFeaturedImageSchema.parse(source)
    if (
      bytes.byteLength !== image.byteLength ||
      createHash('sha256').update(bytes).digest('hex') !== image.sha256
    )
      throw new Error('Source image integrity mismatch')
    const input = Buffer.from(bytes)
    const decoder = sharp(input, { limitInputPixels: 16_000_000, failOn: 'warning' })
    const metadata = await decoder.metadata()
    const format = metadata.format as keyof typeof FORMATS
    if (FORMATS[format] !== image.mimeType || (metadata.pages ?? 1) !== 1)
      throw new Error('Source image format mismatch')
    if ((metadata.orientation ?? 1) !== image.orientation)
      throw new Error('Source image orientation mismatch')
    const swapped = image.orientation >= 5
    const width = swapped ? metadata.height : metadata.width
    const height = swapped ? metadata.width : metadata.height
    if (width !== image.width || height !== image.height)
      throw new Error('Source image dimensions mismatch')
    const rectangle = avatarCropPixels(crop, width, height)
    // Materialize the oriented raster before extraction to avoid decoder ordering ambiguity.
    const oriented = await decoder.autoOrient().raw().toBuffer({ resolveWithObject: true })
    const size = Math.max(1, Math.floor(rectangle.size))
    const left = Math.min(width - size, Math.round(rectangle.x))
    const top = Math.min(height - size, Math.round(rectangle.y))
    const avatar = await sharp(oriented.data, { raw: oriented.info })
      .extract({ left, top, width: size, height: size })
      .resize(rectangle.outputSize, rectangle.outputSize, { withoutEnlargement: true })
      .png()
      .toBuffer()
    if (avatar.byteLength > 2_097_152) throw new Error('Avatar exceeds upload limit')
    return {
      bytes: avatar,
      mimeType: 'image/png' as const,
      width: rectangle.outputSize,
      height: rectangle.outputSize,
    }
  } catch {
    // No image bytes, profile text or untrusted decoder errors escape to logs/UI.
    throw new Error('The profile image could not be prepared. Your current avatar has not changed.')
  }
}
