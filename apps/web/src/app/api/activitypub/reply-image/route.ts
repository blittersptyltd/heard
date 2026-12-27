import type { NextRequest } from 'next/server'
import { z } from 'zod'
import { scopeOf } from '@/lib/server/activitypub/actors'
import { publicResponse } from '@/lib/server/activitypub/remote-actions'
import { imageResponse } from '@/lib/server/activitypub/remote-media'
import { visibleRoom } from '@/lib/server/activitypub/source'
import { federationEnabled, pilot } from '@/lib/server/activitypub/store'
import { createAdminClient } from '@/lib/server/supabase-admin'

export async function GET(req: NextRequest) {
  const missing = () => new Response(null, { status: 404 })
  const params = z
    .object({
      id: z.uuid(),
      publisher: z.string().min(1).max(255),
      index: z.string().regex(/^[0-3]$/),
    })
    .safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!federationEnabled() || !params.success) return missing()
  const { id, publisher, index } = params.data
  const p = await pilot(publisher)
  if (
    !p?.enabled ||
    !(await visibleRoom(p.room_id, scopeOf(p))) ||
    !(await publicResponse(publisher, id))
  )
    return missing()
  const { data } = await createAdminClient()
    .from('activitypub_reply_photos')
    .select('image')
    .eq('action_id', id)
    .eq('position', Number(index))
    .maybeSingle()
    .throwOnError()
  if (!data?.image) return missing()
  return imageResponse(Buffer.from(data.image.slice(2), 'hex'))
}
