import { z } from 'zod'

/** Display text only. Never expose model reasoning, tool payloads or arbitrary metadata. */
export const hermesTranscriptSchema = z.object({
  session: z.string().min(1).max(500),
  cursor: z.string().min(1).max(2048),
  reset: z.boolean(),
  rows: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        role: z.enum(['user', 'assistant']),
        text: z.string().max(500_000),
        timestamp: z.number().positive().finite(),
        submissionId: z.string().max(500).optional(),
      }),
    )
    .max(100),
})
export type HermesTranscript = z.infer<typeof hermesTranscriptSchema>
