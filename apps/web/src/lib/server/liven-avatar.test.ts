import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { createAvatarCrop } from '@heard/core/avatar-crop'
import { prepareLivenAvatar } from './liven-avatar'

async function fixture(orientation = 1) {
  const bytes = await sharp({
    create: { width: 80, height: 40, channels: 4, background: '#975b3280' },
  })
    .png()
    .withMetadata({ orientation })
    .toBuffer()
  const hash = createHash('sha256').update(bytes).digest('hex')
  const width = orientation >= 5 ? 40 : 80
  const height = orientation >= 5 ? 80 : 40
  return {
    bytes,
    source: {
      assetId: 'image',
      assetRevision: hash,
      sha256: hash,
      byteLength: bytes.length,
      mimeType: 'image/png',
      orientation,
      width,
      height,
    },
  }
}
it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'validates orientation %i and creates a square without altering the source',
  async (orientation) => {
    const { bytes, source } = await fixture(orientation)
    const original = Buffer.from(bytes)
    const result = await prepareLivenAvatar(
      bytes,
      source,
      createAvatarCrop(source.width, source.height),
    )
    const metadata = await sharp(result.bytes).metadata()
    expect(metadata.width).toBe(40)
    expect(metadata.height).toBe(40)
    expect(metadata.hasAlpha).toBe(true)
    expect(metadata.orientation).toBeUndefined()
    expect(bytes).toEqual(original)
  },
)
it('rejects tampered bytes, metadata and unsafe crop geometry', async () => {
  const { bytes, source } = await fixture()
  const crop = createAvatarCrop(source.width, source.height)
  for (const changed of [
    { ...source, width: 81 },
    { ...source, orientation: 6 },
    { ...source, mimeType: 'image/jpeg' },
    { ...source, sha256: 'a'.repeat(64), assetRevision: 'a'.repeat(64) },
  ])
    await expect(prepareLivenAvatar(bytes, changed, crop)).rejects.toThrow(
      'current avatar has not changed',
    )
  await expect(
    prepareLivenAvatar(bytes, source, { x: 1, y: 0, width: 1, height: 1 }),
  ).rejects.toThrow()
})
