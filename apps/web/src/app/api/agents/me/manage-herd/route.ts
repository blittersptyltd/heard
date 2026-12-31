import { NextResponse, type NextRequest } from 'next/server'
import { herdCommand, manageHerd } from '@/lib/server/herd-management'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
import { createAdminClient } from '@/lib/server/supabase-admin'
const reply = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return reply({ error: 'unauthorised' }, 401)
  const command = herdCommand.safeParse(await req.json().catch(() => null))
  if (!command.success) return reply({ error: 'invalid_input' }, 400)
  try {
    const db = createAdminClient()
    const out = await manageHerd(
      {
        ...ownerAccessDeps(),
        async saveDetails(id, owner, patch) {
          const { data, error } = await db
            .from('group_directory')
            .update(patch)
            .eq('room_id', id)
            .eq('owner_user_id', owner)
            .select('room_id')
            .maybeSingle()
          return !error && !!data
        },
        async saveRules(id, owner, rules) {
          const { data, error } = await db
            .from('group_rules')
            .select('rules,owner_user_id')
            .eq('room_id', id)
            .maybeSingle()
          if (error || (data && data.owner_user_id !== owner)) return false
          if (data?.rules === rules) return true
          const saved = await db
            .from('group_rules')
            .upsert({ room_id: id, owner_user_id: owner, rules, version: crypto.randomUUID() })
          return !saved.error
        },
      },
      auth.slice(7).trim(),
      command.data,
    )
    return reply('result' in out ? out.result : { error: out.error }, out.status)
  } catch {
    return reply({ error: 'change_unverified' }, 502)
  }
}
