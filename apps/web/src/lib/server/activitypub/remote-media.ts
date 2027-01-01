import 'server-only'
import sharp from 'sharp'
import { fetchPublic } from '../link-preview'
import { remoteUrl } from './transport'
import { publicAuthor } from './subscriptions'

async function publicImage(src: string) {
  const photo = await fetchPublic(remoteUrl(src).href, true)
  if (!/^image\/(jpeg|png|webp|gif|avif)(;|$)/i.test(photo.type)) throw Error('Invalid image')
  return photo.bytes
}
export async function portrait(src: string) {
  const icon = await sharp(await publicImage(src), { limitInputPixels: 16000000 })
    .rotate()
    .resize(80, 80)
    .webp()
    .toBuffer()
  return 'data:image/webp;base64,' + icon.toString('base64')
}
export async function profileDetails(actor: string) {
  const profile = await publicAuthor(actor)
  return {
    name: profile.name,
    nonPerson: profile.nonPerson,
    accountType: profile.accountType,
    username: profile.username,
    profile: profile.profile,
    avatar: profile.icon ? await portrait(profile.icon).catch(() => null) : null,
  }
}
export async function replyImage(source: File | string) {
  const bytes =
    typeof source === 'string' ? await publicImage(source) : Buffer.from(await source.arrayBuffer())
  const image = sharp(bytes, { limitInputPixels: 16000000, failOn: 'error' })
  if (
    !['png', 'jpeg', 'webp', 'gif', 'avif', 'heif'].includes((await image.metadata()).format ?? '')
  )
    throw Error('Invalid photo')
  for (const size of [1600, 1024, 640]) {
    const result = await image
      .clone()
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer()
    if (result.length <= 524288) return result
  }
  throw Error('Photo too large')
}
export function imageResponse(bytes: Buffer) {
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
