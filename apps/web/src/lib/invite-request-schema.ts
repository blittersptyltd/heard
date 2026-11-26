import { z } from 'zod'

export const INVITE_REQUEST_SCHEMA = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Enter your name.')
      .max(80, 'Keep your name under 80 characters.'),
    email: z
      .string()
      .trim()
      .email('Enter a valid email address.')
      .max(254)
      .transform((value) => value.toLowerCase()),
    reason: z
      .string()
      .trim()
      .min(10, 'Tell us a little more about why you’d like to join.')
      .max(2000, 'Keep your reason under 2,000 characters.'),
  })
  .strict()

export interface InviteRequest {
  id: string
  name: string
  email: string
  reason: string
  status: 'pending' | 'sending' | 'failed' | 'invited' | 'declined'
  created_at: string
  reviewed_at: string | null
  sent_at: string | null
}
export interface InviteRequestPage {
  requests: InviteRequest[]
  total: number
}
export const INVITE_REVIEW_SCHEMA = z
  .object({
    id: z.string().uuid(),
    action: z.enum(['approve', 'decline']),
  })
  .strict()
