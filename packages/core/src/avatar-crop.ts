import { z } from 'zod'

/** Coordinates refer to the display raster after EXIF orientation, never encoded dimensions. */
export const avatarCropSchema = z
  .strictObject({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .refine(
    (crop) =>
      crop.x + crop.width <= 1 + Number.EPSILON && crop.y + crop.height <= 1 + Number.EPSILON,
    'Crop extends beyond the image',
  )
export type AvatarCrop = z.infer<typeof avatarCropSchema>
const rasterSchema = z
  .strictObject({
    width: z.number().int().positive().max(16_000_000),
    height: z.number().int().positive().max(16_000_000),
  })
  .refine((size) => size.width * size.height <= 16_000_000, 'Image exceeds pixel limit')

/** Bounded zoom and position controls support both pointer dragging and keyboard inputs. */
export function createAvatarCrop(
  width: number,
  height: number,
  zoom = 1,
  horizontal = 0.5,
  vertical = 0.5,
): AvatarCrop {
  rasterSchema.parse({ width, height })
  z.number().min(1).max(4).parse(zoom)
  z.number().min(0).max(1).parse(horizontal)
  z.number().min(0).max(1).parse(vertical)
  const side = Math.min(width, height) / zoom
  const cropWidth = side / width
  const cropHeight = side / height
  return avatarCropSchema.parse({
    x: (1 - cropWidth) * horizontal,
    y: (1 - cropHeight) * vertical,
    width: cropWidth,
    height: cropHeight,
  })
}

/** Source rectangle for canvas drawImage; keep subpixel precision to avoid aspect distortion. */
export function avatarCropPixels(
  input: AvatarCrop,
  width: number,
  height: number,
): {
  x: number
  y: number
  size: number
  outputSize: number
} {
  rasterSchema.parse({ width, height })
  const crop = avatarCropSchema.parse(input)
  const side = crop.width * width
  if (Math.abs(side - crop.height * height) > 0.000001)
    throw new Error('Avatar crop must be square in display pixels')
  if (side < 1) throw new Error('Avatar crop must contain at least one pixel')
  return {
    x: crop.x * width,
    y: crop.y * height,
    size: side,
    outputSize: Math.min(512, Math.floor(side)),
  }
}
