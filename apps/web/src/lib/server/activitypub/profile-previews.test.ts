import { expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createProfilePreviews } from '../../../../scripts/federation/profile-previews'
import type { PublicProfile } from '../public-profile'

const mxc = 'mxc://heardme.app/'
const photo = async () =>
  new Response(
    new Uint8Array(
      await sharp({
        create: { width: 900, height: 450, channels: 3, background: '#3c6d91' },
      })
        .jpeg()
        .toBuffer(),
    ),
    { headers: { 'content-type': 'image/jpeg' } },
  )
const fixture = (): PublicProfile => ({
  roomId: '!demo',
  userId: '@demo:heardme.app',
  displayName: 'Demo',
  avatarUrl: mxc + 'avatar',
  posts: Array.from({ length: 5 }, (_, i) => ({
    eventId: '$' + i,
    body: 'Test',
    mentions: [],
    ts: 10 - i,
    images: [
      { url: mxc + i, mimetype: 'image/jpeg' },
      { url: mxc + 'next', mimetype: 'image/png' },
    ],
  })),
})
it('only supplies reduced WebP for four checked leads and the avatar, preserving original URLs', async () => {
  const add = createProfilePreviews()
  const a = fixture(),
    b = fixture(),
    read = vi.fn(photo)
  await Promise.all([add(a, read), add(b, read)])
  expect(read).toHaveBeenCalledTimes(5)
  const size = async (src?: string) => sharp(Buffer.from(src!.split(',')[1]!, 'base64')).metadata()
  expect(await size(a.avatarPreview)).toMatchObject({ format: 'webp', width: 160, height: 80 })
  expect(await size(a.posts[0].images[0].preview)).toMatchObject({
    format: 'webp',
    width: 512,
    height: 256,
  })
  expect(a.posts[0].images[0].url).toBe(mxc + '0')
  expect(a.posts[0].images[1].preview).toBeUndefined()
  expect(b.posts[4].images[0].preview).toBeUndefined()
  await add(fixture(), read)
  expect(read).toHaveBeenCalledTimes(5)
})
it('never fetches remote, malformed, hidden, animated or warned media', async () => {
  const a = fixture(),
    read = vi.fn(photo)
  a.avatarUrl = 'mxc://remote.test/id'
  a.posts[0].sensitive = true
  a.posts[1].contentWarning = 'Warning'
  a.posts[2].images[0].mimetype = 'image/gif'
  a.posts[3].images[0].url = mxc + '../untrusted'
  await createProfilePreviews()(a, read)
  expect(read).not.toHaveBeenCalled()
})
it('leaves originals available on slow, invalid, unavailable and oversized images', async () => {
  const a = fixture()
  await createProfilePreviews()(a, async (path) => {
    if (path.endsWith('0')) throw Error('offline')
    if (path.endsWith('1')) return new Response(null, { status: 404 })
    if (path.endsWith('2'))
      return new Response(new Uint8Array(2097153), { headers: { 'content-type': 'image/jpeg' } })
    if (path.endsWith('3')) return new Response('bad', { headers: { 'content-type': 'image/png' } })
    return new Promise<Response>(() => {})
  })
  expect(a).toEqual(fixture())
})
