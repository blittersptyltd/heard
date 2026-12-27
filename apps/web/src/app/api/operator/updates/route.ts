import { createHash, randomUUID } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { authorizeOperator } from '@/lib/server/operator-access'
import { OperatorError } from '@/lib/server/operator'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { serverVersion } from '@/lib/server-version'

const version = z.string().regex(/^\d{1,5}\.\d{1,5}\.\d{1,5}$/)
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const offer = z
  .object({ version, digest, summary: z.string().max(300), expires: z.iso.datetime() })
  .strict()
const report = z
  .object({
    installed: version,
    channel: z.enum(['preview', 'stable']),
    checked: z.iso.datetime().nullable(),
    phase: z.enum([
      'idle',
      'building',
      'switching',
      'verified',
      'failed',
      'unavailable',
      'recovered',
      'blocked',
    ]),
    offer: offer.nullable(),
  })
  .strict()
const input = z.union([
  z.object({ action: z.literal('check') }).strict(),
  z.object({ action: z.literal('update'), version, digest }).strict(),
])
const fields = 'report,heartbeat,request'
const reply = (data: unknown, status = 200) =>
  NextResponse.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } })
const failure = (e: unknown) =>
  e instanceof OperatorError
    ? reply({ error: e.message }, e.status)
    : reply({ error: 'Update service unavailable. Check the runner setup.' }, 503)

async function owner(req: NextRequest) {
  const actor = await authorizeOperator(req, 'staff')
  if (!actor.startsWith('owner:')) throw new OperatorError(403, 'Primary owner required.')
  return actor
}
export async function GET(req: NextRequest) {
  try {
    await owner(req)
    const { data, error } = await createAdminClient().from('heard_updates').select(fields).single()
    if (error || !data) throw Error()
    return reply({ ...data, now: Date.now(), installed: serverVersion })
  } catch (e) {
    return failure(e)
  }
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('x-heard-runner')
    const actor = token ? null : await owner(req)
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({}, 415)
    const raw = await req.text()
    if (raw.length > 2048) return reply({}, 413)
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return reply({}, 400)
    }
    const db = createAdminClient()
    if (token) {
      if (!digest.safeParse(token).success) return reply({}, 403)
      const parsed = z.object({ report, completed: z.uuid().optional() }).strict().safeParse(body)
      if (!parsed.success) return reply({}, 400)
      const { completed, report: status } = parsed.data
      const hash = createHash('sha256').update(token).digest('hex')
      // A lost response may be retried after a new approval. Only clear this exact job.
      if (completed) {
        const { error } = await db
          .from('heard_updates')
          .update({ request: null, report: status, heartbeat: new Date().toISOString() })
          .eq('runner_hash', hash)
          .eq('request->>id', completed)
        if (error) throw Error()
      }
      const { data, error } = await db
        .from('heard_updates')
        .update({ report: status, heartbeat: new Date().toISOString() })
        .eq('runner_hash', hash)
        .select('request')
        .maybeSingle()
      if (error) throw Error()
      if (!data) return reply({}, 403)
      return reply({ request: data.request, installed: serverVersion })
    }
    const parsed = input.safeParse(body)
    if (!parsed.success) return reply({ error: 'Select a published release.' }, 400)
    const action = parsed.data
    let query = db
      .from('heard_updates')
      .update({ request: { ...action, id: randomUUID(), actor, at: new Date().toISOString() } })
      .eq('singleton', true)
      .is('request', null)
      .gt('heartbeat', new Date(Date.now() - 120000).toISOString())
      .eq('report->>installed', serverVersion)
    if (action.action === 'update')
      query = query
        .eq('report->offer->>digest', action.digest)
        .eq('report->offer->>version', action.version)
        .gt('report->offer->>expires', new Date().toISOString())
    const { data, error } = await query.select(fields).maybeSingle()
    if (error) throw Error()
    if (!data)
      return reply({ error: 'The runner or release changed. Refresh and check again.' }, 409)
    return reply({ ...data, now: Date.now(), installed: serverVersion }, 202)
  } catch (e) {
    return failure(e)
  }
}
