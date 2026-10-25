import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { serverEnv } from '@/lib/server/env'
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
      if (error) throw new Error('Could not load group rules.')
      return data
        ? { roomId, owner: data.owner_user_id, rules: data.rules, version: data.version }
        : null
    },
    async creator(roomId) {
      const response = await fetch(
        `${serverEnv().HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state`,
        { headers: { Authorization: req.headers.get('authorization') ?? '' }, cache: 'no-store' },
      )
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json'))
        return null
      const parsed = z
        .array(
          z.object({
            type: z.string(),
            sender: z.string(),
            state_key: z.string(),
            content: z.record(z.string(), z.unknown()),
          }),
        )
        .safeParse(await response.json())
      if (!parsed.success) return null
      const events = parsed.data
      if (
        !events.some(
          (e) => e.type === 'au.heard.group' && e.state_key === '' && e.content.kind === 'shared',
        )
      )
        return null
      return events.find((e) => e.type === 'm.room.create' && e.state_key === '')?.sender ?? null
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
      const { error } = await db
        .from('group_rules')
        .upsert({
          room_id: record.roomId,
          owner_user_id: record.owner,
          rules: record.rules,
          version: record.version,
        })
      if (error) throw new Error('Could not save group rules.')
    },
    async accept(roomId, userId, version) {
      const { error } = await db
        .from('group_rule_acceptances')
        .upsert({
          room_id: roomId,
          user_id: userId,
          version,
          accepted_at: new Date().toISOString(),
        })
      if (error) throw new Error('Could not accept group rules.')
    },
  }
}
export async function GET(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const id = z
    .string()
    .regex(/^![^:]+:.+$/)
    .max(255)
    .safeParse(req.nextUrl.searchParams.get('roomId'))
  if (!id.success) return NextResponse.json({ error: 'Invalid group.' }, { status: 400 })
  try {
    return NextResponse.json(await readGroupRules(realDeps(req), id.data, me))
  } catch {
    return NextResponse.json({ error: 'Could not load group rules.' }, { status: 503 })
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
