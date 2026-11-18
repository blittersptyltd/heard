import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MatrixClient, Room } from 'matrix-js-sdk'
import { decryptAttachment } from 'matrix-encrypt-attachment'
import { encryptAttachmentForRoom, type Attachment } from '../src/attachments.js'

afterEach(() => vi.unstubAllGlobals())
const photo: Attachment = {
  url: 'mxc://local/photo',
  info: { mimetype: 'image/png', size: 4, w: 2, h: 2 },
}
const privateRoom = { hasEncryptionStateEvent: () => true } as Room
function fixture() {
  const uploads: Blob[] = []
  const client = {
    mxcUrlToHttp: () => 'https://matrix.test/photo',
    getAccessToken: () => 'fixture-token',
    getMediaConfig: async () => ({ 'm.upload.size': 1024 }),
    uploadContent: vi.fn(async (blob: Blob) => {
      uploads.push(blob)
      return { content_uri: `mxc://local/encrypted-${uploads.length}` }
    }),
  } as unknown as MatrixClient
  return { client, uploads }
}
describe('editing legacy plaintext attachments in encrypted posts', () => {
  it('encrypts the existing bytes and thumbnail without changing the original descriptor', async () => {
    const { client, uploads } = fixture()
    const fetcher = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4])))
    vi.stubGlobal('fetch', fetcher)
    const input = { ...photo, thumbnail: photo }
    const result = await encryptAttachmentForRoom(client, privateRoom, input)
    expect(result.url).toBeUndefined()
    expect(result.file?.url).toBe('mxc://local/encrypted-1')
    expect(result.thumbnail?.file?.url).toBe('mxc://local/encrypted-2')
    expect(result.thumbnail?.url).toBeUndefined()
    expect(input.url).toBe(photo.url)
    expect(
      new Uint8Array(await decryptAttachment(await uploads[0]!.arrayBuffer(), result.file!)),
    ).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(fetcher).toHaveBeenCalledWith('https://matrix.test/photo', {
      headers: { Authorization: 'Bearer fixture-token' },
    })
    const again = await encryptAttachmentForRoom(client, privateRoom, result)
    expect(again).toBe(result)
    expect(uploads).toHaveLength(2)
  })
  it('leaves public-room media unchanged and fails closed on a download failure', async () => {
    const { client, uploads } = fixture()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 403 })),
    )
    expect(
      await encryptAttachmentForRoom(
        client,
        { hasEncryptionStateEvent: () => false } as Room,
        photo,
      ),
    ).toBe(photo)
    await expect(encryptAttachmentForRoom(client, privateRoom, photo)).rejects.toThrow(
      'download failed',
    )
    expect(uploads).toHaveLength(0)
  })
})
