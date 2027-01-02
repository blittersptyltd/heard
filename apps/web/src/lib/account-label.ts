import { z } from 'zod'

export const accountDecisions = {
  dismiss: 'Keep current label settings',
  accountAI: 'Label account as AI',
  accountAutomated: 'Label account as automated',
  clearLabel: 'Remove server label',
}
export const accountDecision = z.enum(['dismiss', 'accountAI', 'accountAutomated', 'clearLabel'])
export const labels = z.enum(['ai', 'automated'])
export type AccountLabel = z.infer<typeof labels>
export const labelRequests = {
  ai: 'A member labelled this account as AI.',
  automated: 'A member labelled this account as automated.',
  incorrect: 'A member reported an incorrect account label.',
}
export const labelRequest = z.strictObject({
  actor: z
    .union([
      z
        .string()
        .regex(/^@[^\s:]+:[^\s/]+$/)
        .max(255),
      z
        .url({ protocol: /^https$/ })
        .max(1500)
        .refine((value) => {
          if (!URL.canParse(value)) return false
          const url = new URL(value)
          return !url.username && !url.password && !url.hash
        }),
    ])
    .refine((value) => new TextEncoder().encode(value).length <= 1500),
  kind: z.enum(['ai', 'automated', 'incorrect']),
  note: z.string().trim().max(600).optional(),
})
