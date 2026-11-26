import { createHash, randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { profileConnectorBinding } from '@/lib/server/liven-connector'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { encryptSecret, decryptSecret } from '@/lib/server/secrets'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
import { applyInputSchema, prepareLivenApply } from '@/lib/server/liven-apply'
import { queueLivenOngoingUpdate, livenManagerJoinTargets } from '@/lib/server/liven-ongoing-sync'
import { finishPendingLivenAgentSetup } from '@/lib/server/liven-link-flow'
import { serverEnv } from '@/lib/server/env'
import { loadLivenPreview } from '@/lib/server/liven-preview'

const headers = { 'Cache-Control': 'no-store' }
const inputSchema = applyInputSchema.extend({
  baseline: z.strictObject({ displayname: z.string(), avatar_url: z.string() }),
})
function unavailable() {
  return NextResponse.json(
    { error: 'Profile update unavailable; reopen the preview or retry.' },
    { status: 409, headers },
  )
}
async function context(req: NextRequest) {
  const actor = await whoIs(req)
  const deps = realLivenLinkDeps()
  if (!actor || !deps) throw new Error('Unavailable')
  return { actor, deps, db: createAdminClient() }
}
/** Explicit manager Apply queues only this immutable preview; no Matrix credentials cross. */
export async function POST(req: NextRequest) {
  try {
    const { actor, deps, db } = await context(req)
    const raw = await req.text()
    if (raw.length > 8192) throw new Error('Too large')
    const input = inputSchema.parse(JSON.parse(raw))
    const preview = await loadLivenPreview(deps, actor, input.intentId)
    const target = preview.targetUserId
    if (target === actor || (await deps.canControl(actor, target)) !== 'managed_agent')
      throw new Error('Not manager')
    if (
      preview.projection.projectionId !== input.projectionId ||
      preview.projection.contentHash !== input.contentHash
    )
      throw new Error('Stale preview')
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const { data: old, error: readError } = await db
      .from('liven_agent_profile_jobs')
      .select('actor_user_id,request_hash,status')
      .eq('id', input.operationId)
      .maybeSingle()
    if (readError) throw readError
    if (old) {
      if (old.actor_user_id !== actor || old.request_hash !== hash) throw new Error('Conflict')
      if (old.status === 'failed') {
        const { error } = await db
          .from('liven_agent_profile_jobs')
          .update({ status: 'queued', lease_id: null, lease_until: null })
          .eq('id', input.operationId)
          .eq('status', 'failed')
        if (error) throw error
      }
    } else {
      const { error } = await db.from('liven_agent_profile_jobs').insert({
        id: input.operationId,
        actor_user_id: actor,
        target_user_id: target,
        intent_id: input.intentId,
        request_hash: hash,
        request_ciphertext: encryptSecret(
          JSON.stringify({ request: input, source: preview.projection.featuredImage }),
        ),
      })
      if (error) throw error
    }
    return NextResponse.json({ operationId: input.operationId }, { headers })
  } catch {
    return unavailable()
  }
}
export async function GET(req: NextRequest) {
  try {
    const { actor, deps, db } = await context(req)
    if (req.nextUrl.searchParams.has('joining')) {
      return NextResponse.json(
        { targets: await livenManagerJoinTargets(deps, db, actor) },
        { headers },
      )
    }
    if (req.nextUrl.searchParams.has('operation')) {
      const id = z.uuid().parse(req.nextUrl.searchParams.get('operation'))
      const { data, error } = await db
        .from('liven_agent_profile_jobs')
        .select('status')
        .eq('id', id)
        .eq('actor_user_id', actor)
        .single()
      if (error) throw error
      return NextResponse.json(data, { headers })
    }
    const binding = await profileConnectorBinding(actor)
    if (!binding || (await deps.canControl(binding.owner_user_id, actor)) !== 'managed_agent')
      throw new Error('Not connector')
    const owner = binding.owner_user_id
    const target = actor
    await finishPendingLivenAgentSetup(deps, owner, target)
    // Reuses the authenticated connector; only standing consent can enqueue here.
    await queueLivenOngoingUpdate(deps, db, owner, target, async () => {
      const response = await fetch(
        `${serverEnv().HOMESERVER_URL}/_matrix/client/v3/profile/${encodeURIComponent(target)}`,
        {
          headers: { Authorization: req.headers.get('authorization') ?? '' },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        },
      )
      if (!response.ok) throw new Error('Profile unavailable')
      return z
        .object({ displayname: z.string().default(''), avatar_url: z.string().default('') })
        .parse(await response.json())
    })
    const now = new Date().toISOString()
    const { data: jobs, error } = await db
      .from('liven_agent_profile_jobs')
      .select('*')
      .eq('target_user_id', target)
      .eq('actor_user_id', owner)
      .or(`status.eq.queued,and(status.eq.processing,lease_until.lt.${now})`)
      .order('created_at')
      .limit(1)
    if (error) throw error
    const job = jobs?.[0]
    if (!job) return NextResponse.json({ job: null }, { headers })
    const leaseId = randomUUID()
    const { data: claimed, error: claimError } = await db
      .from('liven_agent_profile_jobs')
      .update({
        status: 'processing',
        lease_id: leaseId,
        lease_until: new Date(Date.now() + 180000).toISOString(),
      })
      .eq('id', job.id)
      .eq('status', job.status)
      .eq('request_hash', job.request_hash)
      .or(`lease_id.is.null,lease_until.lt.${now}`)
      .select('id')
      .maybeSingle()
    if (claimError) throw claimError
    if (!claimed) return NextResponse.json({ job: null }, { headers })
    try {
      const input = inputSchema.parse(JSON.parse(decryptSecret(job.request_ciphertext)).request)
      const { baseline, ...request } = input
      const prepared = await prepareLivenApply(deps, owner, request, target)
      if (prepared.status === 'complete') {
        await db
          .from('liven_agent_profile_jobs')
          .update({ status: 'complete' })
          .eq('id', job.id)
          .eq('lease_id', leaseId)
        return NextResponse.json({ job: null }, { headers })
      }
      return NextResponse.json(
        {
          job: {
            ...prepared,
            leaseId,
            owner,
            target,
            baseline,
            intentId: input.intentId,
            crop: input.crop,
          },
        },
        { headers },
      )
    } catch {
      await db
        .from('liven_agent_profile_jobs')
        .update({ status: 'failed' })
        .eq('id', job.id)
        .eq('lease_id', leaseId)
      throw new Error('Could not prepare')
    }
  } catch {
    return unavailable()
  }
}
export async function PATCH(req: NextRequest) {
  try {
    const { actor, deps, db } = await context(req)
    const binding = await profileConnectorBinding(actor)
    if (!binding || (await deps.canControl(binding.owner_user_id, actor)) !== 'managed_agent')
      throw new Error('Not connector')
    const owner = binding.owner_user_id
    const target = actor
    const input = z
      .strictObject({
        operationId: z.uuid(),
        attemptId: z.uuid(),
        leaseId: z.uuid(),
        success: z.boolean(),
      })
      .parse(await req.json())
    const { data, error } = await db
      .from('liven_agent_profile_jobs')
      .select('id')
      .eq('id', input.operationId)
      .eq('actor_user_id', owner)
      .eq('target_user_id', target)
      .eq('lease_id', input.leaseId)
      .eq('status', 'processing')
      .single()
    if (error || !data) throw new Error('Stale receipt')
    await deps.store.finishOperation(owner, input.operationId, input.success, input.attemptId)
    const { error: writeError } = await db
      .from('liven_agent_profile_jobs')
      .update({ status: input.success ? 'complete' : 'failed' })
      .eq('id', input.operationId)
      .eq('lease_id', input.leaseId)
    if (writeError) throw writeError
    return NextResponse.json({ recorded: true }, { headers })
  } catch {
    return unavailable()
  }
}
