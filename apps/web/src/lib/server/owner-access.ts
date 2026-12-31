import 'server-only'
import sharp from 'sharp'
import { z } from 'zod'
import { profileDetailsSchema } from '@heard/core/profile-content'
import {
  matrix,
  whoami,
  resolveProfileRoom,
  joinedRooms,
  prepareImages,
  uploadMedia,
  type PublishDeps,
} from './post-as-owner'
import { selectedHerds } from '../herd-permissions'
import { checkOwnerHerd } from './owner-herds'

export interface ImageAccessDeps extends PublishDeps {
  hermesArtwork?: typeof import('./hermes-image-grants').hermesArtwork
}
export async function assistantIdentity(
  deps: ImageAccessDeps,
  token: string,
  allowArtwork = false,
) {
  const id = await whoami(deps, token)
  if (!id) return { status: 401, error: 'unauthorised' } as const
  const row = await deps.get(id)
  if (!row) {
    const persona = allowArtwork && id.startsWith('@ai.') && (await deps.hermesArtwork?.(id))
    if (persona) return { status: 200, row: persona } as const
    return { status: 403, error: 'not_agent' } as const
  }
  if (row.revoked_at) return { status: 403, error: 'revoked' } as const
  return { status: 200, row } as const
}
export async function ownerCredential(
  deps: PublishDeps,
  row: { owner_publish_token_ciphertext: string | null; owner_user_id: string },
) {
  try {
    const token = row.owner_publish_token_ciphertext
      ? deps.decrypt(row.owner_publish_token_ciphertext)
      : null
    return token && (await whoami(deps, token)) === row.owner_user_id ? token : null
  } catch {
    return null
  }
}

/** Only the authenticated assistant can inspect its private grants. No owner credentials returned. */
export async function assistantAccess(deps: ImageAccessDeps, token: string) {
  const identity = await assistantIdentity(deps, token, true)
  if (identity.status !== 200) return identity
  const row = identity.row
  const ownerToken = await ownerCredential(deps, row)
  const anyHerd = row.can_post_in_any_herd === true
  const roomIds =
    'permissions' in row
      ? selectedHerds({ ...row.permissions, image: row.herd_image_ids })
      : anyHerd && ownerToken
        ? await joinedRooms(deps, ownerToken)
        : (row.owner_herd_ids ?? [])
  const herds: { roomId: string; name: string; reason: string | null; canPost: boolean }[] = []
  // Bound concurrent room reads: an owner may have many chats and profile rooms as well as herds.
  for (let offset = 0; offset < roomIds.length; offset += 8) {
    const batch = await Promise.all(
      roomIds.slice(offset, offset + 8).map(async (roomId) => {
        const herd = ownerToken
          ? await checkOwnerHerd(
              deps,
              ownerToken,
              row.owner_user_id,
              roomId,
              undefined,
              'personaRevision' in row ? 'creator' : 'delegate',
            )
          : { roomId, name: roomId, reason: 'owner_sign_in_required' }
        if ('permissions' in row && !row.permissions.publish?.includes(roomId))
          return { ...herd, canPost: false, reason: 'grant_off' }
        return { ...herd, canPost: herd.reason === null }
      }),
    )
    // Discovery must never include DMs, profile rooms, archived herds or rooms the owner left.
    herds.push(...batch.filter((herd) => !anyHerd || herd.reason !== 'herd_unavailable'))
  }
  let profileUpdateReason: string | null = !row.can_update_owner_profile
    ? 'grant_off'
    : !ownerToken
      ? 'owner_sign_in_required'
      : null
  if (!profileUpdateReason && ownerToken) {
    const publicRoom = await resolveProfileRoom(deps, ownerToken, row.owner_user_id, 'everyone')
    if (!publicRoom) profileUpdateReason = 'public_profile_required'
    else {
      const encryption = await matrix(
        deps,
        ownerToken,
        `/_matrix/client/v3/rooms/${encodeURIComponent(publicRoom)}/state/m.room.encryption/`,
      )
      if (!encryption || encryption.status !== 404)
        profileUpdateReason = 'encrypted_or_unavailable_profile'
    }
  }
  return {
    status: 200,
    result: {
      agentUserId: row.matrix_user_id,
      ownerUserId: row.owner_user_id,
      credentialReady: Boolean(ownerToken),
      ...('permissions' in row
        ? { herdPermissions: { ...row.permissions, image: row.herd_image_ids } }
        : {}),
      herdImages: {
        roomIds: row.herd_image_ids ?? [],
        requiresCreator: true,
        supportsEncryptedHerds: false,
      },
      herdPosts: {
        scope: anyHerd ? 'any' : 'selected',
        includesFutureHerds: anyHerd,
        requiresOwnerMembership: true,
        supportsEncryptedHerds: false,
      },
      profilePosts: {
        granted: row.can_post_as_owner,
        available: row.can_post_as_owner && Boolean(ownerToken),
      },
      profileUpdates: {
        granted: row.can_update_owner_profile ?? false,
        available: profileUpdateReason === null,
        reason: profileUpdateReason,
        fields: ['name', 'avatar', 'publicBio'],
        requiresExistingPublicProfile: true,
      },
      herds,
    },
  } as const
}
export const ownerProfileInput = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    publicBio: z.string().trim().max(500).optional(),
    avatar: z
      .object({
        base64: z.string().min(1).max(7_000_000),
        mimetype: z.enum(['image/png', 'image/jpeg', 'image/webp']).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0)

export async function updateOwnerProfile(
  deps: PublishDeps,
  agentToken: string,
  input: z.infer<typeof ownerProfileInput>,
) {
  const parsed = ownerProfileInput.safeParse(input)
  if (!parsed.success) return { status: 400, error: 'invalid_input' }
  const identity = await assistantIdentity(deps, agentToken)
  if (identity.status !== 200) return identity
  const row = identity.row
  if (!row.can_update_owner_profile) return { status: 403, error: 'grant_off' }
  const token = await ownerCredential(deps, row)
  if (!token) return { status: 403, error: 'publish_unavailable' }
  // Do not create a public profile, change privacy, or send private bio content in plaintext.
  const roomId = await resolveProfileRoom(deps, token, row.owner_user_id, 'everyone')
  if (!roomId) return { status: 409, error: 'public_profile_required' }
  const enc = await matrix(
    deps,
    token,
    `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/state/m.room.encryption/`,
  )
  if (!enc || enc.status !== 404) return { status: 403, error: 'encrypted_profile' }
  const prepared = input.avatar ? prepareImages([input.avatar], row.owner_user_id) : null
  if (
    prepared &&
    (!prepared.ok ||
      prepared.images[0]?.kind !== 'bytes' ||
      prepared.images[0].bytes.length > 5 * 1024 * 1024)
  )
    return { status: 400, error: 'invalid_input' }
  if (prepared?.ok && prepared.images[0]?.kind === 'bytes') {
    try {
      const metadata = await sharp(prepared.images[0].bytes, {
        limitInputPixels: 40_000_000,
      }).metadata()
      if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? ''))
        return { status: 400, error: 'invalid_input' }
    } catch {
      return { status: 400, error: 'invalid_input' }
    }
  }
  const applied: string[] = []
  const put = async (path: string, body: unknown) => {
    const res = await matrix(deps, token, path, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res?.ok) throw new Error('update_failed')
    return res.json()
  }
  const profilePath = `/_matrix/client/v3/profile/${encodeURIComponent(row.owner_user_id)}`
  const roomPath = `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}`
  try {
    // Preserve the existing intro video and fail closed if its public event cannot be read.
    let previousDetails: Record<string, unknown> = { version: 1, bio: '', intro: null }
    if (input.publicBio !== undefined) {
      const pointerResponse = await matrix(
        deps,
        token,
        `${roomPath}/state/au.heard.profile_details_pointer/`,
      )
      if (!pointerResponse || (!pointerResponse.ok && pointerResponse.status !== 404))
        throw new Error('profile_read_failed')
      if (pointerResponse.ok) {
        const pointer = await pointerResponse.json()
        if (typeof pointer.event_id !== 'string') throw new Error('profile_read_failed')
        const eventResponse = await matrix(
          deps,
          token,
          `${roomPath}/event/${encodeURIComponent(pointer.event_id)}`,
        )
        if (!eventResponse?.ok) throw new Error('profile_read_failed')
        const event = await eventResponse.json()
        if (event.type !== 'au.heard.profile_details' || event.sender !== row.owner_user_id)
          throw new Error('profile_read_failed')
        previousDetails = profileDetailsSchema.parse(event.content)
      }
    }
    if (input.name !== undefined) {
      await put(`${profilePath}/displayname`, { displayname: input.name })
      applied.push('name')
      await put(`${roomPath}/state/m.room.name/`, { name: input.name })
    }
    if (prepared?.ok && prepared.images[0]?.kind === 'bytes') {
      const image = prepared.images[0]
      const url = await uploadMedia(deps, token, image.bytes, image.mimetype)
      if (!url) throw new Error('upload_failed')
      await put(`${profilePath}/avatar_url`, { avatar_url: url })
      applied.push('avatar')
      await put(`${roomPath}/state/m.room.avatar/`, { url })
    }
    if (input.publicBio !== undefined) {
      const sent = await put(`${roomPath}/send/au.heard.profile_details/${crypto.randomUUID()}`, {
        ...previousDetails,
        version: 1,
        bio: input.publicBio,
      })
      if (typeof sent.event_id !== 'string') throw new Error('update_failed')
      await put(`${roomPath}/state/au.heard.profile_details_pointer/`, { event_id: sent.event_id })
      applied.push('publicBio')
    }
    return { status: 200, result: { ownerUserId: row.owner_user_id, roomId, applied } }
  } catch {
    return { status: 502, error: 'profile_update_incomplete', applied }
  }
}
