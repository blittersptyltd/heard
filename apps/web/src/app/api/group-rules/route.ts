import { herdRoomIdSchema } from '@heard/core/herd-content'
import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { sharedGroupCreator } from '@/lib/server/group-authority'
import { createAdminClient } from '@/lib/server/supabase-admin'
import {
  changeGroupRules,
  groupRulesInput,
  readGroupRules,
  type GroupRulesDeps,
} from '@/lib/server/group-rules'

function realDeps(req: NextRequest): GroupRulesDeps {
  const db = createAdminClient()
  return {
    async read(roomId) {
      const { data, error } = await db
        .from('group_rules')
        .select('*')
        .eq('room_id', roomId)
        .maybeSingle()
      if (error) throw new Error('Could not load community rules.')
      return data
        ? { roomId, owner: data.owner_user_id, rules: data.rules, version: data.version }
        : null
    },
    async creator(roomId) {
      return sharedGroupCreator(req.headers.get('authorization') ?? '', roomId)
    },
    async accepted(roomId, userId, version) {
      const { data, error } = await db
        .from('group_rule_acceptances')
        .select('version')
        .eq('room_id', roomId)
        .eq('user_id', userId)
        .eq('version', version)
        .maybeSingle()
      if (error) throw new Error('Could not check rules acceptance.')
      return !!data
    },
    async save(record) {
      const { error } = await db.from('group_rules').upsert({
        room_id: record.roomId,
        owner_user_id: record.owner,
        rules: record.rules,
        version: record.version,
      })
      if (error) throw new Error('Could not save community rules.')
    },
    async accept(roomId, userId, version) {
      const { error } = await db.from('group_rule_acceptances').upsert({
        room_id: roomId,
        user_id: userId,
        version,
        accepted_at: new Date().toISOString(),
      })
      if (error) throw new Error('Could not accept community rules.')
    },
  }
}
export async function GET(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const id = herdRoomIdSchema.safeParse(req.nextUrl.searchParams.get('roomId'))
  if (!id.success) return NextResponse.json({ error: 'Invalid community.' }, { status: 400 })
  try {
    return NextResponse.json(await readGroupRules(realDeps(req), id.data, me))
  } catch {
    return NextResponse.json({ error: 'Could not load community rules.' }, { status: 503 })
  }
}
export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = groupRulesInput.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid rules request.' }, { status: 400 })
  try {
    return NextResponse.json(await changeGroupRules(realDeps(req), me, input.data))
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Could not update rules.' },
      { status: 409 },
    )
  }
}
