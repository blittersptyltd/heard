import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { disclosureSchema } from '@/lib/post-metadata'
import { serverPolicy, checkPublication, rulings } from '@/lib/server/automation'
import { serverEnv } from '@/lib/server/env'
import { equalSecret } from '@/lib/server/security-crypto'
import { whoIs } from '@/lib/server/matrix-auth'
import { serviceId } from '@/lib/automation'
import { createAdminClient } from '@/lib/server/supabase-admin'
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const publish = z.strictObject({
  actor: serviceId,
  service: z.boolean(),
  post: z.boolean(),
  scheduled: z.boolean(),
  builtIn: z.boolean(),
  origin: disclosureSchema.optional(),
})
export async function GET() {
  const { generated, features, declaration, automation } = await serverPolicy()
  return reply({ generated, features, declaration, automation })
}
export async function POST(req: NextRequest) {
  const key = serverEnv().AUTH_GATEWAY_KEY
  const body = await req.json().catch(() => null)
  if (key && equalSecret(req.headers.get('x-heard-gateway-key') ?? '', key)) {
    const p = publish.safeParse(body)
    if (!p.success) return reply({ error: 'Invalid publication metadata.' }, 400)
    const error = await checkPublication(p.data)
    return error ? reply({ error }, 403) : reply({ ok: true })
  }
  const me = await whoIs(req)
  if (!me) return reply({}, 401)
  const query = z.strictObject({ events: z.array(z.string().max(2048)).max(600) }).safeParse(body)
  if (query.success)
    return reply(
      [...(await rulings(query.data.events))].map(([id, r]) => ({
        id,
        outcome: r.outcome,
        media: r.media,
      })),
    )
  const db = createAdminClient()
  // An owner may appeal on behalf of an active service they manage.
  const { data: agents } = await db
    .from('agents')
    .select('matrix_user_id')
    .eq('owner_user_id', me)
    .is('revoked_at', null)
    .throwOnError()
  const accounts = [me, ...agents.map((a) => a.matrix_user_id)]
  if (body?.action === 'decisions') {
    const { data } = await db
      .from('reports')
      .select('id,category,reported_user_id,event_id,outcome,resolution,created_at')
      .in('reported_user_id', accounts)
      .not('outcome', 'is', null)
      .order('resolved_at', { ascending: false })
      .limit(50)
      .throwOnError()
    return reply(data)
  }
  const appeal = z
    .strictObject({
      appeal: z.number().int().positive(),
      reason: z.string().trim().min(1).max(900),
    })
    .safeParse(body)
  if (!appeal.success) return reply({}, 400)
  const { data } = await db
    .from('reports')
    .select('id,room_id,event_id,outcome,resolution,reported_user_id,category')
    .eq('id', appeal.data.appeal)
    .in('reported_user_id', accounts)
    .not('outcome', 'is', null)
    .maybeSingle()
    .throwOnError()
  if (!data) return reply({}, 404)
  const { error } = await db.from('reports').insert({
    room_id: data.room_id,
    event_id: data.event_id,
    reported_user_id: data.reported_user_id,
    reporter_user_id: me,
    category: data.category === 'account' ? 'account' : 'automation',
    appeal_of: data.id,
    reason: 'Appeal of #' + data.id + ' (' + data.outcome + ') · ' + appeal.data.reason,
  })
  return error ? reply({}, 409) : reply({ ok: true }, 201)
}
