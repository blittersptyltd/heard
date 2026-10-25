import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { sharedGroupCreator } from '@/lib/server/group-authority'
import {
  directoryInput,
  readDirectory,
  saveDirectory,
  type DirectoryDeps,
  type DirectoryEntry,
} from '@/lib/server/group-directory'

function realDeps(req: NextRequest): DirectoryDeps {
  const db = createAdminClient()
  const fromRow = (row: Record<string, unknown>): DirectoryEntry =>
    directoryInput.parse({
      roomId: row.room_id,
      name: row.name,
      description: row.description,
      imageMxc: row.image_mxc,
      listed: row.listed,
      joinMode: row.join_mode,
    })
  return {
    creator: (id) => sharedGroupCreator(req.headers.get('authorization') ?? '', id),
    async save(entry, owner) {
      const { error } = await db.from('group_directory').upsert({
        room_id: entry.roomId,
        owner_user_id: owner,
        name: entry.name,
        description: entry.description,
        image_mxc: entry.imageMxc,
        listed: entry.listed,
        join_mode: entry.joinMode,
      })
      if (error) throw new Error('Could not save group details.')
    },
    async read(id) {
      const { data, error } = await db
        .from('group_directory')
        .select('*')
        .eq('room_id', id)
        .maybeSingle()
      if (error) throw new Error('Could not read group details.')
      return data ? fromRow(data) : null
    },
    async search(query, offset) {
      let request = db.from('group_directory').select('*').eq('listed', true)
      // Escape pattern characters; never interpolate user input into PostgREST filter syntax.
      if (query) request = request.ilike('name', `%${query.replace(/[\\%_]/g, '\\$&')}%`)
      const { data, error } = await request
        .order('name')
        .order('room_id')
        .range(offset, offset + 23)
      if (error) throw new Error('Could not load groups.')
      return (data ?? []).map(fromRow)
    },
  }
}
export async function GET(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = z
    .object({
      roomId: directoryInput.shape.roomId.optional(),
      q: z.string().trim().max(100).default(''),
      offset: z.coerce.number().int().min(0).max(100000).default(0),
    })
    .safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!input.success) return NextResponse.json({ error: 'Invalid search.' }, { status: 400 })
  try {
    const deps = realDeps(req)
    const { roomId, q, offset } = input.data
    return NextResponse.json(
      roomId
        ? { entry: await readDirectory(deps, me, roomId) }
        : { entries: await deps.search(q, offset) },
      { headers: { 'Cache-Control': 'private, no-store' } },
    )
  } catch {
    return NextResponse.json({ error: 'Could not load groups.' }, { status: 503 })
  }
}
export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = directoryInput.safeParse(await req.json().catch(() => null))
  if (!input.success) return NextResponse.json({ error: 'Invalid group details.' }, { status: 400 })
  try {
    return NextResponse.json({ entry: await saveDirectory(realDeps(req), me, input.data) })
  } catch {
    return NextResponse.json(
      { error: 'Could not save. Only the group creator can change its listing.' },
      { status: 403 },
    )
  }
}
