import { z } from 'zod'

/** Shared by the form and the route so both sides agree on what a valid signup is. */
export const SIGNUP_SCHEMA = z.object({
  inviteCode: z.string().trim().min(4).max(64),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,32}$/, 'Use 3 to 32 letters, numbers or underscores'),
  password: z.string().min(10, 'At least 10 characters').max(256),
})

export type SignupInput = z.infer<typeof SIGNUP_SCHEMA>
