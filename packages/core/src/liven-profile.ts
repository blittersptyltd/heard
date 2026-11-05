import { z } from 'zod'

const HASH = /^[a-f0-9]{64}$/
const validUnicode = (value: string) =>
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value)
const approvedText = z
  .string()
  .refine(validUnicode, 'Invalid Unicode')
  .refine((value) => value === value.trim(), 'Approved text must already be trimmed')
const opaqueId = z.string().min(1).max(512)

export const livenFeaturedImageSchema = z
  .strictObject({
    assetId: opaqueId,
    assetRevision: z.string().regex(HASH),
    sha256: z.string().regex(HASH),
    mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    byteLength: z.number().int().positive().max(2_097_152),
    width: z.number().int().positive().max(16_000_000),
    height: z.number().int().positive().max(16_000_000),
    orientation: z.number().int().min(1).max(8),
  })
  .refine((image) => image.width * image.height <= 16_000_000, 'Image exceeds pixel limit')
  .refine((image) => image.assetRevision === image.sha256, 'Image revision must match its hash')

/** Validate authenticated source data without silently changing approved values. */
export const livenProfileProjectionSchema = z.strictObject({
  schemaVersion: z.literal('liven.heard-profile/1'),
  profileId: opaqueId,
  projectionId: opaqueId,
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  contentHash: z.string().regex(HASH),
  approvedAt: z.iso.datetime(),
  status: z.literal('approved'),
  displayName: approvedText.refine(
    (value) => [...value].length >= 1 && [...value].length <= 120,
    'Name must contain 1–120 code points',
  ),
  description: approvedText.refine(
    (value) => value.length <= 500,
    'Description exceeds 500 UTF-16 code units',
  ),
  featuredImage: livenFeaturedImageSchema.nullable(),
})
export type LivenProfileProjection = z.infer<typeof livenProfileProjectionSchema>

/** JCS for this fixed schema: keys sorted recursively, strings unchanged, safe integer numbers. */
export function canonicalLivenProfileContent(input: LivenProfileProjection): string {
  const profile = livenProfileProjectionSchema.parse(input)
  const image = profile.featuredImage
  return JSON.stringify({
    description: profile.description,
    displayName: profile.displayName,
    featuredImage: image
      ? {
          assetId: image.assetId,
          assetRevision: image.assetRevision,
          byteLength: image.byteLength,
          height: image.height,
          mimeType: image.mimeType,
          orientation: image.orientation,
          sha256: image.sha256,
          width: image.width,
        }
      : null,
  })
}

/** Hash equality is integrity only; callers must separately verify source/target authorization. */
export async function verifyLivenProfileContent(input: unknown): Promise<LivenProfileProjection> {
  try {
    const profile = livenProfileProjectionSchema.parse(input)
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(canonicalLivenProfileContent(profile)),
    )
    const hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
    if (hash !== profile.contentHash) throw new Error('Liven profile content hash does not match')
    return profile
  } catch (error) {
    throw new Error('Liven profile could not be verified', { cause: error })
  }
}

export type AppliedLivenProfile = {
  issuer: string
  projection: LivenProfileProjection
}

/** Pure preview decision. Does not authorize a write or discard an applied avatar. */
export function planLivenProfileRefresh(
  applied: AppliedLivenProfile,
  incoming: AppliedLivenProfile,
): {
  changed: boolean
  avatar: 'preserve' | 'review-crop' | 'review-removal'
} {
  const previous = livenProfileProjectionSchema.parse(applied.projection)
  const next = livenProfileProjectionSchema.parse(incoming.projection)
  if (applied.issuer !== incoming.issuer || previous.profileId !== next.profileId)
    throw new Error('A different Liven source requires a new link')
  if (next.revision < previous.revision) throw new Error('Stale Liven profile revision')
  if (next.revision === previous.revision && JSON.stringify(previous) !== JSON.stringify(next))
    throw new Error('Liven revision changed after approval')
  if (next.revision !== previous.revision && next.projectionId === previous.projectionId)
    throw new Error('Liven projection ID was reused')
  const before = previous.featuredImage
  const after = next.featuredImage
  const sameImage =
    before === null
      ? after === null
      : after !== null &&
        before.assetId === after.assetId &&
        before.assetRevision === after.assetRevision
  return {
    changed: previous.projectionId !== next.projectionId,
    avatar: sameImage ? 'preserve' : after ? 'review-crop' : 'review-removal',
  }
}
