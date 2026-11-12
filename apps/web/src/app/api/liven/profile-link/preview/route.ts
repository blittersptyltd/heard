import { connectorBinding } from '@/lib/server/liven-connector'
import { createAdminClient } from '@/lib/server/supabase-admin'
import { decryptSecret } from '@/lib/server/secrets'
import { avatarCropSchema } from '@heard/core/avatar-crop'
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
    let initialCrop = null
    if (preview.targetUserId !== actor && preview.linked && preview.projection.featuredImage) {
      const { data, error } = await createAdminClient()
        .from('liven_agent_profile_jobs')
        .select('request_ciphertext')
        .eq('actor_user_id', actor)
        .eq('target_user_id', preview.targetUserId)
        .eq('intent_id', preview.intentId)
        .eq('status', 'complete')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      if (data) {
        const previous = JSON.parse(decryptSecret(data.request_ciphertext))
        const source = preview.projection.featuredImage
        if (
          previous.source?.assetId === source.assetId &&
          previous.source?.assetRevision === source.assetRevision
        )
          initialCrop = avatarCropSchema.parse(previous.request.crop)
      }
    }
    const binding =
      preview.targetUserId === actor ? null : await connectorBinding(preview.targetUserId)
    return NextResponse.json(
      {
        initialCrop,
        autoApply: preview.autoApply,
        ongoingUpdates: preview.tokens.link.ongoingUpdates === true,
        returnPath:
          preview.targetUserId === actor
            ? '/settings/profile'
            : binding
              ? `/messages/${encodeURIComponent(binding.room_id)}`
              : '/messages',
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
