import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { harnessDirectory } from '@/lib/harness-identity'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { isAssistantAccount } from '@/lib/agent-role'

const report = z.object({
  owner: z
    .string()
    .max(255)
    .regex(/^@[^:\s]+:[^\s]+$/)
    .optional(),
  harness: z.enum(['hermes', 'grokbot']),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
})
function failure(status: number) {
  return NextResponse.json({ error: 'Identity report unavailable' }, { status })
}
export async function POST(req: NextRequest) {
  const userId = await whoIs(req)
  if (!userId) return failure(401)
  if (!isAssistantAccount(userId) && !userId.startsWith('@ai.')) return failure(403)
  const parsed = report.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return failure(400)
  let { owner } = parsed.data
  const db = createAdminClient()
  if (isAssistantAccount(userId)) {
    const { data, error } = await db
      .from('agents')
      .select('owner_user_id,revoked_at')
      .eq('matrix_user_id', userId)
      .maybeSingle()
    if (error) return failure(503)
    if (!data || data.revoked_at || (owner && owner !== data.owner_user_id)) return failure(403)
    owner = data.owner_user_id
  }
  if (!owner || owner === userId) return failure(400)
  const { error } = await db.from('agent_harness_identities').upsert({
    user_id: userId,
    owner_user_id: owner,
    harness: parsed.data.harness,
    fingerprint: parsed.data.fingerprint,
  })
  return error ? failure(503) : new Response(null, { status: 204 })
}
export async function GET(req: NextRequest) {
  const owner = await whoIs(req)
  if (!owner) return failure(401)
  const { data, error, count } = await createAdminClient()
    .from('agent_harness_identities')
    .select('user_id,harness,fingerprint', { count: 'exact' })
    .eq('owner_user_id', owner)
  // Fail closed if the API row cap is reached and might hide a conflicting report.
  if (error || data.length !== count) return failure(503)
  return NextResponse.json(harnessDirectory(data), {
    headers: { 'Cache-Control': 'private, no-store' },
  })
}
