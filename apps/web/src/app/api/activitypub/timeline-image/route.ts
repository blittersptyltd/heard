import type { NextRequest } from 'next/server'
import sharp from 'sharp'
import { z } from 'zod'
import { localMember } from '@/lib/server/activitypub/group-post'
import { previewImage } from '@/lib/server/activitypub/reply-counts'
import { fetchPublic } from '@/lib/server/link-preview'
import { whoIs } from '@/lib/server/matrix-auth'
import { createAdminClient } from '@/lib/server/supabase-admin'

export async function GET(req: NextRequest) {
  const user = await whoIs(req)
  const reader = user && localMember(user)
  if (!reader) return new Response(null, { status: 401 })
  const params = req.nextUrl.searchParams
  const sub = z.uuid().safeParse(params.get('from')),
    id = params.get('post')
  const index = z.coerce.number().int().min(0).max(3).safeParse(params.get('index'))
  if (!sub.success || !index.success || !id || id.length > 2048)
    return new Response(null, { status: 400 })
  const { data } = await createAdminClient()
    .from('activitypub_remote_posts')
    .select('photos,object_id,body,activitypub_subscriptions!inner(reader,state)')
    .eq('subscription', sub.data)
    .eq('activity_id', id)
    .eq('withdrawn', false)
    .eq('activitypub_subscriptions.reader', reader)
    .eq('activitypub_subscriptions.state', 'accepted')
    .maybeSingle()
    .throwOnError()
  if (!data) return new Response(null, { status: 404 })
  try {
    const preview = params.has('preview')
    const url = preview
      ? await previewImage(data.object_id, data.body)
      : data.photos?.[index.data]?.url
    if (!url) return new Response(null, { status: 404 })
    const image = await fetchPublic(url, true)
    if (
      !['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'].includes(
        image.type.split(';')[0]!,
      )
    )
      return new Response(null, { status: 415 })
    const bytes = await sharp(image.bytes, { limitInputPixels: 32000000 })
      .rotate()
      .resize({
        width: preview ? 800 : 1200,
        height: preview ? 800 : 1200,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp()
      .toBuffer()
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'image/webp',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch {
    return new Response(null, { status: 502 })
  }
}
