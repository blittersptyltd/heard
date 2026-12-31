import 'server-only'
import sharp from 'sharp'
import { z } from 'zod'
import { assistantIdentity, ownerCredential, type ImageAccessDeps } from './owner-access'
import { checkHerdImageOwner } from './owner-herds'
import { prepareImages, uploadMedia } from './post-as-owner'
import { directoryInput } from './group-directory'

export const herdImageQuery = z.object({ herdId: directoryInput.shape.roomId }).strict()
export const herdImageChange = herdImageQuery.extend({
  expectedImageMxc: directoryInput.shape.imageMxc,
  image: z.object({ base64: z.string().min(1).max(2200000) }).strict(),
})
export interface ArtworkDeps extends ImageAccessDeps {
  readImage(
    roomId: string,
    owner: string,
  ): Promise<{ name: string; imageMxc: string | null } | null>
  replaceImage(
    agent: string,
    owner: string,
    roomId: string,
    previous: string | null,
    image: string,
    revision?: string,
  ): Promise<boolean>
}

async function squareImage(base64: string, owner: string) {
  const prepared = prepareImages([{ base64 }], owner)
  const file = prepared.ok && prepared.images[0]
  if (!file || file.kind !== 'bytes') return null
  try {
    const image = sharp(file.bytes, { limitInputPixels: 40000000 })
    const metadata = await image.metadata()
    if (!['jpeg', 'png', 'webp'].includes(metadata.format) || (metadata.pages ?? 1) > 1) return null
    return await image
      .rotate()
      .resize(512, 512, { fit: 'cover', position: 'centre' })
      // Preserve pixels for already-sized artwork when replacing an image.
      .webp(
        metadata.width === 512 && metadata.height === 512 ? { lossless: true } : { quality: 90 },
      )
      .toBuffer()
  } catch {
    return null
  }
}

export async function assistantHerdImage(
  deps: ArtworkDeps,
  agentToken: string,
  input: z.infer<typeof herdImageQuery> | z.infer<typeof herdImageChange>,
) {
  const identity = await assistantIdentity(deps, agentToken, true)
  if (identity.status !== 200) return identity
  const { row } = identity
  const { herdId } = input
  if (!row.herd_image_ids?.includes(herdId)) return { status: 403, error: 'grant_off' }
  const revision = 'personaRevision' in row ? row.personaRevision : undefined
  if (revision === null) return { status: 403, error: 'grant_off' }
  const token = await ownerCredential(deps, row)
  if (!token) return { status: 403, error: 'publish_unavailable' }
  const owner = row.owner_user_id
  const reason = await checkHerdImageOwner(deps, token, owner, herdId)
  if (reason) return { status: 403, error: reason }
  const current = await deps.readImage(herdId, owner)
  if (!current) return { status: 404, error: 'herd_unavailable' }
  if (!('image' in input)) return { status: 200, result: { herdId, ...current } }
  if (current.imageMxc !== input.expectedImageMxc)
    return { status: 409, error: 'herd_image_conflict' }
  const bytes = await squareImage(input.image.base64, owner)
  if (!bytes) return { status: 400, error: 'invalid_image' }
  const imageMxc = await uploadMedia(deps, token, bytes, 'image/webp')
  if (!imageMxc || !directoryInput.shape.imageMxc.safeParse(imageMxc).success)
    return { status: 502, error: 'upload_failed' }
  // The database checks the grant and prior image again at write time.
  try {
    if (
      !(await deps.replaceImage(
        row.matrix_user_id,
        owner,
        herdId,
        current.imageMxc,
        imageMxc,
        revision,
      ))
    )
      return { status: 409, error: 'herd_image_conflict' }
    const saved = await deps.readImage(herdId, owner)
    if (saved?.imageMxc === imageMxc)
      return { status: 200, result: { herdId, ...saved, verified: true } }
  } catch {
    // The write could already have committed. Never encourage blind retries.
  }
  return { status: 502, error: 'herd_image_unverified' }
}
