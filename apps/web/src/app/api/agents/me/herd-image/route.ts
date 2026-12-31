import { NextResponse, type NextRequest } from 'next/server'
import {
  assistantHerdImage,
  herdImageQuery,
  herdImageChange,
} from '@/lib/server/assistant-herd-image'
import { ownerAccessDeps } from '@/lib/server/owner-access-deps'
import { createAdminClient } from '@/lib/server/supabase-admin'

async function handle(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith('Bearer '))
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const parsed =
    req.method === 'GET'
      ? herdImageQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams))
      : herdImageChange.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'invalid_input' }, { status: 400 })
  try {
    const db = createAdminClient()
    const out = await assistantHerdImage(
      {
        ...ownerAccessDeps(),
        async readImage(roomId, owner) {
          const { data, error } = await db
            .from('group_directory')
            .select('name,image_mxc')
            .eq('room_id', roomId)
            .eq('owner_user_id', owner)
            .maybeSingle()
          if (error) throw new Error('read_failed')
          return data ? { name: data.name, imageMxc: data.image_mxc } : null
        },
        async replaceImage(agent, owner, roomId, previous, image, revision) {
          const { data, error } = await db.rpc(
            revision ? 'set_hermes_herd_image' : 'set_assistant_herd_image',
            {
              ...(revision ? { p_revision: revision } : {}),
              p_agent: agent,
              p_owner: owner,
              p_room: roomId,
              p_previous: previous,
              p_image: image,
            },
          )
          if (error) throw new Error('save_failed')
          return data === true
        },
      },
      auth.slice(7).trim(),
      parsed.data,
    )
    return NextResponse.json('result' in out ? out.result : { error: out.error }, {
      status: out.status,
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch {
    return NextResponse.json({ error: 'service_unavailable' }, { status: 503 })
  }
}
export { handle as GET, handle as POST }
