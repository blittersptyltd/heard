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
      tags: row.tags ?? [],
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
        ...(entry.tags !== undefined ? { tags: entry.tags } : {}),
        image_mxc: entry.imageMxc,
        listed: entry.listed,
        join_mode: entry.joinMode,
      })
      if (error) throw new Error('Could not save community details.')
    },
    async read(id) {
      const { data, error } = await db
        .from('group_directory')
        .select('*')
        .eq('room_id', id)
        .maybeSingle()
      if (error) throw new Error('Could not read community details.')
      return data ? fromRow(data) : null
    },
    async search(query, offset) {
      const { data, error } = await db.rpc('search_herd_directory', {
        search_query: query.normalize('NFKC').replace(/^#+/, '').trim(),
        result_offset: offset,
      })
      if (error) throw new Error('Could not load communities.')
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
    return NextResponse.json({ error: 'Could not load communities.' }, { status: 503 })
  }
}
export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = directoryInput.safeParse(await req.json().catch(() => null))
  if (!input.success)
    return NextResponse.json({ error: 'Invalid community details.' }, { status: 400 })
  try {
    return NextResponse.json({ entry: await saveDirectory(realDeps(req), me, input.data) })
  } catch {
    return NextResponse.json(
      { error: 'Could not save. Only the community creator can change its listing.' },
      { status: 403 },
    )
  }
}

// A crop is saved separately so it cannot publish draft text or change visibility.
const imageInput = directoryInput.pick({ roomId: true, imageMxc: true }).strict()
export async function PATCH(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const input = imageInput.safeParse(await req.json().catch(() => null))
  if (!input.success)
    return NextResponse.json({ error: 'Invalid community image.' }, { status: 400 })
  const { roomId, imageMxc } = input.data
  try {
    const owner = await sharedGroupCreator(req.headers.get('authorization') ?? '', roomId)
    if (owner !== me)
      return NextResponse.json(
        { error: 'Only the community creator can change its image.' },
        { status: 403 },
      )
    const { data, error } = await createAdminClient()
      .from('group_directory')
      .update({ image_mxc: imageMxc })
      .eq('room_id', roomId)
      .select('image_mxc')
      .single()
    if (error || !data || data.image_mxc !== imageMxc) throw new Error('Image not saved')
    return NextResponse.json({ imageMxc: data.image_mxc })
  } catch {
    return NextResponse.json({ error: 'Could not save the community image.' }, { status: 503 })
  }
}
