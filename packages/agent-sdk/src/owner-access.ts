import { z } from 'zod'
import { toWireImage, type PostAsMeImage } from './post-as-owner.js'
interface OwnerService {
  appUrl: string
  agentToken: string
  fetch?: typeof fetch
}
async function call(input: OwnerService, path: string, body?: unknown) {
  const res = await (input.fetch ?? fetch)(
    `${input.appUrl.replace(/\/+$/, '')}/api/agents/me/${path}`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${input.agentToken}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
  )
  const result = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    // Codes only, never arbitrary upstream error strings or credentials.
    const codes = [
      'change_unverified',
      'post_unavailable',
      'post_unverified',
      'protected_member',
      'not_owner_post',
      'cannot_post',
      'herd_rules',
      'rules_not_accepted',
      'unauthorised',
      'not_agent',
      'revoked',
      'grant_off',
      'not_herd_creator',
      'encrypted_herd',
      'herd_unavailable',
      'invalid_image',
      'upload_failed',
      'herd_image_unverified',
      'herd_image_conflict',
      'publish_unavailable',
      'public_profile_required',
      'encrypted_profile',
      'invalid_input',
      'profile_update_incomplete',
    ]
    const code = codes.includes(String(result.error)) ? String(result.error) : 'service_unavailable'
    const applied = Array.isArray(result.applied)
      ? result.applied.filter((f) => ['name', 'avatar', 'publicBio'].includes(String(f)))
      : []
    throw new Error(
      `heard: ${code}${applied.length ? `; already applied: ${applied.join(', ')}` : ''}`,
    )
  }
  return result
}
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
  const result = await call(service, 'manage-herd', input)
  if (input.action === 'read') {
    if (!input.eventId) throw Error('heard: post_unverified')
    const saved = z
      .object({
        action: z.literal('read'),
        herdId: z.literal(input.herdId),
        eventId: z.literal(input.eventId),
        author: z.string().min(1),
        publishedAt: z.number().int(),
        editedAt: z.number().int().optional(),
        format: z.literal('markdown'),
        text: z.string().max(25000),
        images: z
          .array(
            z.object({
              url: z.string().startsWith('mxc://'),
              mimetype: z.string(),
              w: z.number().optional(),
              h: z.number().optional(),
              description: z.string().optional(),
            }),
          )
          .max(6),
        contentWarning: z.string().optional(),
        sensitive: z.boolean(),
      })
      .safeParse(result)
    if (!saved.success) throw Error('heard: post_unverified')
    return saved.data
  }
  if (
    result.herdId !== input.herdId ||
    result.action !== input.action ||
    (input.action === 'publish' ? result.canPost !== true : result.applied !== true)
  )
    throw Error('heard: change_unverified')
  return result
}
