import { z } from 'zod'
import type { NextRequest } from 'next/server'
import { whoIsDevice } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

const event = z
  .string()
  .regex(/^\$[^\s/]+$/)
  .max(255)
const request = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('claim'),
    id: event,
    source: event,
    target: z.enum(['everyone', 'connections']),
  }),
  z.object({ action: z.literal('finish'), id: event, operation: z.uuid(), destination: event }),
])

export async function POST(req: NextRequest) {
  const identity = await whoIsDevice(req)
  if (!identity?.deviceId) return new Response(null, { status: 401 })
  const parsed = request.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return new Response(null, { status: 400 })
  const input = parsed.data
  const db = createAdminClient()
  if (input.action === 'claim') {
    const { data, error } = await db.rpc('claim_post_audience', {
      p_author: identity.userId,
      p_device: identity.deviceId,
      p_post: input.id,
      p_source: input.source,
      p_target: input.target,
    })
    if (error || !data) return new Response(null, { status: error ? 503 : 409 })
    return Response.json({ operation: data })
  }
  const { error } = await db
    .from('post_audience_operations')
    .update({ pending: false, current_event: input.destination })
    .eq('author', identity.userId)
    .eq('post_id', input.id)
    .eq('device', identity.deviceId)
    .eq('operation_id', input.operation)
  return new Response(null, { status: error ? 503 : 204 })
}
