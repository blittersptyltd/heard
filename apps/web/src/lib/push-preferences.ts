import { z } from 'zod'

export const pushPreferencesSchema = z.object({
  dms: z.boolean(),
  comments: z.boolean(),
  likes: z.boolean(),
})
export type PushPreferences = z.infer<typeof pushPreferencesSchema>
export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  dms: true,
  comments: false,
  likes: false,
}

export const pushContextSchema = z.object({
  kind: z.enum(['dm', 'comment', 'like']),
  focusEventId: z.string().startsWith('$').max(255).optional(),
  title: z.string().trim().min(1).max(160),
  href: z
    .string()
    .max(2048)
    .refine((value) => {
      try {
        const url = new URL(value, 'https://heard.invalid')
        return (
          url.origin === 'https://heard.invalid' &&
          /^\/(dm|g|u)\/[^/]+$/.test(url.pathname) &&
          !url.hash &&
          [...url.searchParams.keys()].every((key) => key === 'post')
        )
      } catch {
        return false
      }
    }),
})
export type PushContext = z.infer<typeof pushContextSchema>
