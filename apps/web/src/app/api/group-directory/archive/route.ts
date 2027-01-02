import { NextResponse, type NextRequest } from 'next/server'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { mayDeleteSharedGroup } from '@/lib/server/group-authority'
import { archiveDirectory } from '@/lib/server/group-directory'

/** Delete group: unlist it before the group itself is archived in Matrix (see deleteGroup). */
export async function POST(req: NextRequest) {
  const me = await whoIs(req)
  if (!me) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const authorization = req.headers.get('authorization') ?? ''
  const db = createAdminClient()
  try {
    const result = await archiveDirectory(
      {
        mayDelete: (roomId, user) => mayDeleteSharedGroup(authorization, roomId, user),
        async unlist(roomId) {
          const { error } = await db
            .from('group_directory')
            .update({ listed: false })
            .eq('room_id', roomId)
          if (error) throw new Error('Could not unlist the group.')
        },
      },
      me,
      await req.json().catch(() => null),
    )
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    const forbidden = error instanceof Error && error.message.startsWith('Only')
    return NextResponse.json(
      { error: forbidden ? error.message : 'Could not delete the group. Try again.' },
      { status: forbidden ? 403 : 400 },
    )
  }
}
