import { z } from 'zod'

/** Display text only. Never expose model reasoning, tool payloads or arbitrary metadata. */
export const hermesTranscriptSchema = z.object({
  session: z.string().min(1).max(500),
  cursor: z.string().min(1).max(2048),
  reset: z.boolean(),
  caughtUp: z.boolean().optional(),
  rows: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        role: z.enum(['user', 'assistant']),
        text: z.string().max(500_000),
        timestamp: z.number().nonnegative().finite(),
        kind: z.literal('activity').optional(),
        images: z
          .array(z.object({ id: z.string().min(1).max(200), reference: z.string().max(4096) }))
          .max(4)
          .optional(),
        submissionId: z.string().max(500).optional(),
      }),
    )
    .max(100),
})
export type HermesTranscript = z.infer<typeof hermesTranscriptSchema>

export const hermesLiveSchema = z.object({
  session: z.string().min(1).max(500),
  text: z.string().max(16000),
  active: z.boolean(),
  phase: z.enum(['working', 'replying', 'tool', 'approval', 'input', 'saving']),
})
export type HermesLive = z.infer<typeof hermesLiveSchema>
