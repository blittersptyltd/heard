import { z } from 'zod'

export const deviceApprovalSchema = z.object({
  id: z.string().uuid(),
  deviceId: z.string().min(1).max(255),
  displayName: z.string().min(1).max(255),
  ts: z.number(),
  expiresAt: z.number(),
})
export type DeviceApproval = z.infer<typeof deviceApprovalSchema>
