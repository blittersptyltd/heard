import { toWireImage, type PostAsMeImage } from './post-as-owner.js'
import { call, getHerdPost, type OwnerService } from './owner-api.js'
export function assistantAccess(input: OwnerService) {
  return call(input, 'access')
}
export async function updateOwnerProfile(
  input: OwnerService & { name?: string; publicBio?: string; avatar?: PostAsMeImage },
) {
  const avatar = input.avatar ? await toWireImage(input.avatar, input.fetch ?? fetch) : undefined
  return call(input, 'profile', {
    ...(input.name === undefined ? {} : { name: input.name }),
    ...(input.publicBio === undefined ? {} : { publicBio: input.publicBio }),
    ...(avatar ? { avatar: { base64: avatar.base64, mimetype: avatar.mimetype } } : {}),
  })
}

type HerdTarget = OwnerService & { herdId: string }
function readHerdResult(target: HerdTarget, result: Record<string, unknown>) {
  if (
    result.herdId !== target.herdId ||
    typeof result.name !== 'string' ||
    !(
      result.imageMxc === null ||
      (typeof result.imageMxc === 'string' && /^mxc:\/\/[^/]+\/[^/?#]+$/.test(result.imageMxc))
    )
  )
    throw new Error('heard: herd_image_unverified')
  return { herdId: target.herdId, name: result.name, imageMxc: result.imageMxc }
}
export async function getHerdImage(input: HerdTarget) {
  const result = await call(input, 'herd-image?herdId=' + encodeURIComponent(input.herdId))
  return readHerdResult(input, result)
}

export async function updateHerdImage(
  input: HerdTarget & {
    expectedImageMxc: string | null
    image: Pick<PostAsMeImage, 'path' | 'base64' | 'mimetype'>
  },
) {
  // Fail before accessing a local file if this grant is missing, stale or unsupported.
  const current = await getHerdImage(input)
  if (current.imageMxc !== input.expectedImageMxc) throw new Error('heard: herd_image_conflict')
  const { path, base64, mimetype } = input.image
  if (!!path === !!base64) throw new Error('heard: supply exactly one image path or base64 value')
  const image = await toWireImage({ path, base64, mimetype }, input.fetch ?? fetch)
  if (!image.base64) throw new Error('heard: invalid_image')
  const result = await call(input, 'herd-image', {
    herdId: input.herdId,
    expectedImageMxc: input.expectedImageMxc,
    image: { base64: image.base64 },
  })
  const saved = readHerdResult(input, result)
  if (result.verified !== true || !saved.imageMxc || saved.imageMxc === input.expectedImageMxc)
    throw new Error('heard: herd_image_unverified')
  return { ...saved, verified: true }
}

export async function manageHerd(
  service: OwnerService,
  input: { herdId: string; action: string; eventId?: string },
) {
  if (input.action === 'read') {
    if (!input.eventId) throw Error('heard: post_unverified')
    return getHerdPost(service, input.herdId, input.eventId)
  }
  const result = await call(service, 'manage-herd', input)
  if (
    result.herdId !== input.herdId ||
    result.action !== input.action ||
    (input.action === 'publish' ? result.canPost !== true : result.applied !== true)
  )
    throw Error('heard: change_unverified')
  return result
}
