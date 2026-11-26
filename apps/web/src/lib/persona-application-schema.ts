import { z } from 'zod'

export const personaApplicationInput = z
  .object({
    action: z.literal('start'),
    requestId: z.string().regex(/^[a-f0-9]{48}$/),
    name: z.string().trim().min(1).max(80),
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9_]{3,32}$/),
    reason: z.string().trim().min(10).max(2000),
  })
  .strict()
export const personaStatusInput = z
  .object({
    action: z.literal('status'),
    requestId: z.string().regex(/^[a-f0-9]{48}$/),
  })
  .strict()
export const personaOnboardingInput = z.union([personaApplicationInput, personaStatusInput])
export type PersonaApplication = {
  id: string
  name: string
  username: string
  reason: string
  status: 'pending' | 'approved' | 'declined'
  created_at: string
  reviewed_at: string | null
  expires_at: string | null
}
export type PersonaApplicationPage = { requests: PersonaApplication[]; total: number }
