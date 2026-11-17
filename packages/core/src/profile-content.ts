// Pure content validation; no Matrix client is loaded by server consumers.
import { z } from 'zod'
import { matrixImageSchema as PREVIEW_IMAGE } from './links.js'

export const MAX_VIDEO_BYTES = 24 * 1024 * 1024
export const MAX_VIDEO_DURATION_MS = 180_000
export const videoInfoSchema = z.object({
  mimetype: z.enum(['video/mp4', 'video/webm', 'video/quicktime']),
  size: z.number().positive().max(MAX_VIDEO_BYTES),
  duration: z.number().positive().max(MAX_VIDEO_DURATION_MS),
})

export const profileVideoSchema = z
  .object({
    ...PREVIEW_IMAGE.shape,
    info: PREVIEW_IMAGE.shape.info.extend(videoInfoSchema.shape),
    thumbnail: PREVIEW_IMAGE.optional(),
  })
  .refine((value) => !!(value.file || value.url))
export const profileDetailsSchema = z
  .object({
    version: z.literal(1),
    bio: z.string().trim().max(500),
    intro: profileVideoSchema.nullable().default(null),
  })
  .superRefine((value, ctx) => {
    if (value.intro && value.intro.info.duration > 60_000)
      ctx.addIssue({ code: 'custom', message: 'Introduction must be under one minute.' })
  })
export type ProfileDetails = z.infer<typeof profileDetailsSchema>
