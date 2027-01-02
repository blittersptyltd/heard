import { NextResponse, type NextRequest } from 'next/server'
import { accountDecision } from '@/lib/account-label'
import { serverPolicy } from '@/lib/server/automation'
import { policyInput, transition, outcomes } from '@/lib/automation'
import { z } from 'zod'
import { authorizeOperator } from '@/lib/server/operator-access'
import { operatorSso } from '@/lib/server/operator-sso'
import { operatorDeps } from '@/lib/server/operator-deps'
import { operatorAction, OperatorError } from '@/lib/server/operator'
import { createAdminClient } from '@/lib/server/supabase-admin'

type Context = { params: Promise<{ workspace: string }> }
const staffInput = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('add'),
      email: z.string().trim().email().max(254).toLowerCase(),
      role: z.enum(['administrator', 'moderator']),
    })
    .strict(),
  z.object({ action: z.literal('remove'), id: z.string().uuid() }).strict(),
])
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const resolveInput = z
  .object({
    action: z.literal('report.resolve'),
    id,
    resolution: z.string().trim().min(1).max(1000),
  })
  .strict()
function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
async function handle(req: NextRequest, ctx: Context) {
  try {
    const { workspace } = await ctx.params
    if (!['staff', 'alerts', 'report-alerts', 'moderation', 'automation'].includes(workspace))
      return reply({ error: 'Unknown section.' }, 404)
    const actor = await authorizeOperator(
      req,
      workspace === 'staff' || workspace === 'automation'
        ? 'staff'
        : workspace === 'moderation' || workspace === 'report-alerts'
          ? 'moderate'
          : 'admin',
    )
    if (workspace === 'staff' && !operatorSso())
      return reply({ error: 'Staff accounts require single sign-on.' }, 403)
    const db = createAdminClient()
    if (workspace === 'automation' && req.method === 'GET') return reply(await serverPolicy())
    if (req.method === 'POST') {
      if (!req.headers.get('content-type')?.includes('application/json'))
        return reply({ error: 'JSON required.' }, 415)
      const raw = await req.text()
      if (raw.length > 8192) return reply({ error: 'Request is too large.' }, 413)
      let input: unknown
      try {
        input = JSON.parse(raw)
      } catch {
        return reply({ error: 'Invalid JSON.' }, 400)
      }
      if (workspace === 'automation') {
        const { settings, restart } = z
          .strictObject({ settings: policyInput, restart: z.boolean() })
          .parse(input)
        const before = await serverPolicy()
        if (before.revision !== settings.revision)
          return reply({ error: 'Settings changed. Refresh before saving.' }, 409)
        const next = transition(before, settings, restart)
        const { data } = await db
          .rpc('save_heard_automation', {
            p_actor: actor,
            p_revision: before.revision,
            p_settings: next,
          })
          .throwOnError()
        return data
          ? reply(next)
          : reply({ error: 'Settings changed. Refresh before saving.' }, 409)
      }
      if (workspace === 'moderation') {
        if ((input as { action?: string })?.action === 'label.review') {
          const decision = z
            .strictObject({
              action: z.literal('label.review'),
              id,
              outcome: accountDecision,
              resolution: z.string().trim().min(5).max(1000),
              evidence: z.boolean(),
            })
            .parse(input)
          if (decision.outcome !== 'dismiss' && !decision.evidence)
            return reply({ error: 'Review direct evidence first.' }, 400)
          const { data } = await db
            .rpc('review_account_label', {
              p_actor: actor,
              p_id: decision.id,
              p_outcome: decision.outcome,
              p_note: decision.resolution,
            })
            .throwOnError()
          return data
            ? reply({ ok: true })
            : reply({ error: 'Refresh the queue. This report may already be resolved.' }, 409)
        }
        if ((input as { action?: string })?.action === 'review') {
          const decision = z
            .strictObject({
              action: z.literal('review'),
              id,
              outcome: z.enum(outcomes),
              media: z.number().int().min(0).max(11).optional(),
              resolution: z.string().trim().min(5).max(1000),
              evidence: z.boolean(),
            })
            .parse(input)
          if (!['dismiss', 'restore', 'reinstate'].includes(decision.outcome) && !decision.evidence)
            return reply({ error: 'Review direct evidence first.' }, 400)
          const { data } = await db
            .rpc('resolve_automation_report', {
              p_actor: actor,
              p_id: decision.id,
              p_outcome: decision.outcome,
              p_media: decision.outcome === 'aiMedia' ? (decision.media ?? 0) : null,
              p_note: decision.resolution,
            })
            .throwOnError()
          return data
            ? reply({ ok: true })
            : reply({ error: 'Check the target or refresh the queue.' }, 409)
        }
        const command = resolveInput.parse(input)
        return reply(await operatorAction(operatorDeps(), actor, command))
      }
      if (workspace === 'alerts' || workspace === 'report-alerts') {
        const { through } = z.object({ through: id }).strict().parse(input)
        if (workspace === 'report-alerts') {
          const { data } = await db
            .from('admin_alerts')
            .select('id')
            .eq('kind', 'report.created')
            .eq('id', through)
            .maybeSingle()
            .throwOnError()
          if (!data) return reply({}, 400)
        }
        await db.rpc('mark_admin_alerts_read', { p_actor: actor, p_id: through }).throwOnError()
      } else {
        const command = staffInput.parse(input)
        const { error } = await db.rpc('change_admin_staff', {
          p_owner: actor.slice('owner:'.length),
          p_issuer: operatorSso()!.issuer,
          p_email: command.action === 'add' ? command.email : null,
          p_role: command.action === 'add' ? command.role : null,
          p_remove: command.action === 'remove' ? command.id : null,
        })
        if (error?.code === '23505' || error?.message === 'primary_owner')
          return reply({ error: 'This person is already on the team.' }, 409)
        if (error) throw error
      }
      return reply({ ok: true })
    }
    if (workspace === 'staff') {
      const { data } = await db.rpc('list_admin_staff').order('email').throwOnError()
      return reply(data)
    }
    if (workspace === 'alerts' || workspace === 'report-alerts') {
      const { data: read } = await db
        .from('admin_alert_reads')
        .select('through_id')
        .eq('actor', actor)
        .maybeSingle()
        .throwOnError()
      const through = Number(read?.through_id ?? 0)
      const recent = db.from('admin_alerts').select('id,kind,subject,created_at')
      const unread = db
        .from('admin_alerts')
        .select('id', { count: 'exact', head: true })
        .gt('id', through)
      if (workspace === 'report-alerts') {
        recent.eq('kind', 'report.created')
        unread.eq('kind', 'report.created')
      }
      const [{ data }, { count }] = await Promise.all([
        recent.order('id', { ascending: false }).limit(30).throwOnError(),
        unread.throwOnError(),
      ])
      return reply({ items: data, unread: count, through })
    }
    let query = db
      .from('reports')
      .select(
        'id,reason,reported_user_id,reporter_user_id,created_at,resolved_at,resolution,event_id,room_id,category,outcome,appeal_of',
      )
      .order('id', { ascending: false })
      .limit(26)
    query =
      req.nextUrl.searchParams.get('status') === 'resolved'
        ? query.not('resolved_at', 'is', null)
        : query.is('resolved_at', null)
    const before = req.nextUrl.searchParams.get('before')
    if (before !== null) query = query.lt('id', id.parse(Number(before)))
    const { data } = await query.throwOnError()
    const actors = data.filter((r) => r.category === 'account').map((r) => r.reported_user_id)
    const current = new Map<string, string>()
    if (actors.length) {
      const labels = await db.rpc('account_labels_for_review', { p_actors: actors }).throwOnError()
      for (const row of labels.data) current.set(row.actor, row.kind)
    }
    return reply({
      items: data
        .slice(0, 25)
        .map((row) => ({ ...row, serverLabel: current.get(row.reported_user_id) })),
      next: data.length > 25 ? data[24]!.id : null,
    })
  } catch (error) {
    if (error instanceof OperatorError) return reply({ error: error.message }, error.status)
    if (error instanceof z.ZodError) return reply({ error: 'Check the fields and try again.' }, 400)
    return reply({ error: 'Could not load or save this section. Refresh and try again.' }, 503)
  }
}
export { handle as GET, handle as POST }
