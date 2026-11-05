import { unlinkLivenProfile } from '@/lib/server/liven-unlink'
import { NextResponse, type NextRequest } from 'next/server'
import { createAvatarCrop } from '@heard/core/avatar-crop'
import { whoIs } from '@/lib/server/matrix-auth'
import { realLivenLinkDeps } from '@/lib/server/liven-link-deps'
import { loadLivenPreview } from '@/lib/server/liven-preview'
import { prepareLivenAvatar } from '@/lib/server/liven-avatar'
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
export async function GET(req: NextRequest) {
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404, headers })
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    const preview = await loadLivenPreview(
      deps,
      actor,
      req.nextUrl.searchParams.get('intent') ?? '',
    )
    if (req.nextUrl.searchParams.get('image') === '1') {
      if (preview.projection.projectionId !== req.nextUrl.searchParams.get('revision'))
        throw new Error('Profile changed')
      const source = preview.projection.featuredImage
      if (!source) throw new Error('No approved image')
      const bytes = await deps.client.readImage(preview.tokens, preview.projection)
      // Decode validation must succeed before original bytes reach the authorized browser.
      await prepareLivenAvatar(bytes, source, createAvatarCrop(source.width, source.height))
      return new Response(new Uint8Array(bytes), {
        headers: {
          ...headers,
          'Content-Type': source.mimeType,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    return NextResponse.json(
      {
        intentId: preview.intentId,
        targetUserId: preview.targetUserId,
        projection: preview.projection,
        linked: preview.linked,
      },
      { headers },
    )
  } catch {
    return NextResponse.json(
      { error: 'This profile preview is unavailable or has changed. Please reconnect Liven.' },
      { status: 409, headers },
    )
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const deps = realLivenLinkDeps()
    if (!deps) return NextResponse.json({ error: 'not_available' }, { status: 404, headers })
    const actor = await whoIs(req)
    if (!actor) return NextResponse.json({ error: 'unauthorised' }, { status: 401, headers })
    await unlinkLivenProfile(deps, actor, req.nextUrl.searchParams.get('intent') ?? '')
    return new Response(null, { status: 204, headers })
  } catch {
    return NextResponse.json(
      { error: 'Could not disconnect the profile. Please retry.' },
      { status: 409, headers },
    )
  }
}
