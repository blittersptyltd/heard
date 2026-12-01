import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decryptAttachment, encryptAttachment } from 'matrix-encrypt-attachment'
import { describe, expect, it, vi } from 'vitest'
import { HeardAgent } from '../src/agent.js'
import {
  UploadTooLargeError,
  buildPostContent,
  prepareImageSource,
  readAttachedImage,
  uploadPostImage,
  type MediaClient,
} from '../src/media.js'

const PNG = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0,
  0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 15, 4, 0, 9, 251, 3, 253, 99,
  38, 197, 87, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
])

function client(opts: {
  encrypted: boolean
  limit?: number
}): MediaClient & { uploaded: Buffer[] } {
  const uploaded: Buffer[] = []
  return {
    uploaded,
    async uploadContent(data, contentType) {
      uploaded.push(Buffer.from(data))
      return contentType === 'application/octet-stream' ? 'mxc://local/cipher' : 'mxc://local/plain'
    },
    async doRequest() {
      return { 'm.upload.size': opts.limit ?? 1024 * 1024 }
    },
    async getRoomStateEvent() {
      if (!opts.encrypted) {
        const missing = new Error('not found') as Error & { statusCode?: number }
        missing.statusCode = 404
        throw missing
      }
      return { algorithm: 'm.megolm.v1.aes-sha2' }
    },
  }
}

describe('post images', () => {
  it('supports long posts and rejects text above the shared limit', () => {
    expect(buildPostContent('a'.repeat(25_000)).body).toHaveLength(25_000)
    expect(() => buildPostContent('a'.repeat(25_001))).toThrow()
  })
  it('builds the same post content shape as createPost', () => {
    expect(
      buildPostContent('hello', [], [], { contentWarning: ' Spoilers ', sensitive: true }),
    ).toEqual({ body: 'hello', version: 1, contentWarning: 'Spoilers', sensitive: true })
    expect(() => buildPostContent('hello', [], [], { contentWarning: 'a'.repeat(501) })).toThrow()
    expect(buildPostContent('hello')).toEqual({ body: 'hello', version: 1 })
    expect(buildPostContent('hello @bob', [], ['@bob:local'])).toEqual({
      body: 'hello @bob',
      version: 1,
      'm.mentions': { user_ids: ['@bob:local'] },
    })
    const image = {
      url: 'mxc://local/plain',
      info: { mimetype: 'image/png', size: 4, w: 1, h: 1 },
    }
    expect(buildPostContent('  look  ', [image])).toEqual({
      body: 'look',
      version: 1,
      images: [image],
    })
    expect(buildPostContent('', [image]).body).toBe('')
    expect(() => buildPostContent('   ')).toThrow(/text or an image/)
    expect(() =>
      buildPostContent(
        'x',
        Array.from({ length: 7 }, () => image),
      ),
    ).toThrow(/at most 6/)
  })

  it('reads a file path and measures a png', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'heard-img-'))
    const path = join(dir, 'dot.png')
    writeFileSync(path, PNG)
    const image = await prepareImageSource({ path })
    expect(image.mimetype).toBe('image/png')
    expect(image.width).toBe(1)
    expect(image.height).toBe(1)
    expect(image.bytes.equals(PNG)).toBe(true)
  })

  it('reads a base64 data url', async () => {
    const image = await prepareImageSource({
      base64: `data:image/png;base64,${PNG.toString('base64')}`,
    })
    expect(image.mimetype).toBe('image/png')
    expect(image.bytes.equals(PNG)).toBe(true)
  })

  it('rejects a non-image', async () => {
    await expect(
      prepareImageSource({ data: Buffer.from('hello'), mimetype: 'text/plain' }),
    ).rejects.toThrow(/not an image/)
  })

  it('encrypts uploads in encrypted rooms so heard can decrypt them', async () => {
    const media = client({ encrypted: true })
    const attachment = await uploadPostImage(media, '!room:local', { data: PNG })
    expect(attachment.url).toBeUndefined()
    expect(attachment.file?.url).toBe('mxc://local/cipher')
    expect(attachment.info).toEqual({ mimetype: 'image/png', size: PNG.length, w: 1, h: 1 })
    expect(media.uploaded[0]!.subarray(0, 8).equals(PNG.subarray(0, 8))).toBe(false)
    const plain = await decryptAttachment(toArrayBuffer(media.uploaded[0]!), attachment.file!)
    expect(Buffer.from(plain).equals(PNG)).toBe(true)
  })

  it('uploads plaintext in a public room', async () => {
    const media = client({ encrypted: false })
    const attachment = await uploadPostImage(media, '!room:local', {
      data: PNG,
      width: 12,
      height: 8,
    })
    expect(attachment.file).toBeUndefined()
    expect(attachment.url).toBe('mxc://local/plain')
    expect(attachment.info).toMatchObject({ mimetype: 'image/png', w: 12, h: 8 })
    expect(media.uploaded[0]!.equals(PNG)).toBe(true)
  })

  it('refuses a file over the homeserver limit before upload', async () => {
    const media = client({ encrypted: false, limit: 8 })
    await expect(uploadPostImage(media, '!room:local', { data: PNG })).rejects.toBeInstanceOf(
      UploadTooLargeError,
    )
    expect(media.uploaded).toHaveLength(0)
  })

  it('downloads an https image and sniffs the mime when the header is vague', async () => {
    const image = await prepareImageSource(
      { url: 'https://cdn.example/dot.jpg' },
      {
        fetch: async () =>
          new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
            headers: { 'content-type': 'application/octet-stream' },
          }),
      },
    )
    expect(image.mimetype).toBe('image/jpeg')
  })

  it('downloads a png from https and uploads those bytes', async () => {
    const media = client({ encrypted: false })
    const attachment = await uploadPostImage(
      media,
      '!room:local',
      { url: 'https://cdn.example/dot.png' },
      {
        fetch: async () => new Response(PNG, { headers: { 'content-type': 'image/png' } }),
      },
    )
    expect(attachment.url).toBe('mxc://local/plain')
    expect(attachment.info.mimetype).toBe('image/png')
    expect(media.uploaded[0]!.equals(PNG)).toBe(true)
  })

  it('rejects an https response that is not an image, even with an image content-type', async () => {
    const html = '<html>nope</html>'
    await expect(
      prepareImageSource(
        { url: 'https://cdn.example/page' },
        { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html' } }) },
      ),
    ).rejects.toThrow(/not an image/)
    await expect(
      prepareImageSource(
        { url: 'https://cdn.example/fake.png' },
        { fetch: async () => new Response(html, { headers: { 'content-type': 'image/png' } }) },
      ),
    ).rejects.toThrow(/not an image/)
  })

  it('rejects a failed download and a non-http url', async () => {
    await expect(
      prepareImageSource(
        { url: 'https://cdn.example/missing.png' },
        { fetch: async () => new Response('missing', { status: 404 }) },
      ),
    ).rejects.toThrow(/image download failed \(404\)/)
    await expect(prepareImageSource({ url: 'ftp://example.com/a.png' })).rejects.toThrow(
      /http or https/,
    )
    await expect(
      prepareImageSource({ path: '/tmp/x.png', url: 'https://cdn.example/a.png' }),
    ).rejects.toThrow(/exactly one/)
  })

  it('stops an https download that declares or streams past the size limit', async () => {
    await expect(
      prepareImageSource(
        { url: 'https://cdn.example/big.png' },
        {
          maxBytes: 32,
          fetch: async () =>
            new Response(PNG, {
              headers: { 'content-type': 'image/png', 'content-length': '9999' },
            }),
        },
      ),
    ).rejects.toBeInstanceOf(UploadTooLargeError)

    const chunk = new Uint8Array(64)
    await expect(
      prepareImageSource(
        { url: 'https://cdn.example/stream.bin' },
        {
          maxBytes: 80,
          fetch: async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(chunk)
                  controller.enqueue(chunk)
                  controller.close()
                },
              }),
              { headers: { 'content-type': 'application/octet-stream' } },
            ),
        },
      ),
    ).rejects.toBeInstanceOf(UploadTooLargeError)
  })

  it('refuses an https image over the homeserver limit before upload', async () => {
    const media = client({ encrypted: false, limit: 8 })
    await expect(
      uploadPostImage(
        media,
        '!room:local',
        { url: 'https://cdn.example/big.png' },
        {
          fetch: async () =>
            new Response(PNG, {
              headers: { 'content-type': 'image/png', 'content-length': '9999' },
            }),
        },
      ),
    ).rejects.toBeInstanceOf(UploadTooLargeError)
    expect(media.uploaded).toHaveLength(0)
  })
})

function toArrayBuffer(bytes: Buffer): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return copy
}

describe('viewing attached images', () => {
  const attachment = { url: 'mxc://local/photo', info: { mimetype: 'image/png', size: PNG.length } }
  const base = {
    content: { images: [attachment] },
    imageIndex: 0,
    encryptedEvent: false,
    homeserverUrl: 'https://matrix.example',
    accessToken: 'test-token',
  }
  it('returns public pixels using authenticated homeserver media, not a supplied HTTP URL', async () => {
    const result = await readAttachedImage({
      ...base,
      fetch: async (url, init) => {
        expect(String(url)).toBe(
          'https://matrix.example/_matrix/client/v1/media/download/local/photo',
        )
        expect(init?.headers).toEqual({ Authorization: 'Bearer test-token' })
        expect(init?.redirect).toBe('error')
        return new Response(PNG)
      },
    })
    expect(result.bytes).toEqual(PNG)
    expect(result).toMatchObject({ mimetype: 'image/png', width: 1, height: 1, imageCount: 1 })
    await expect(
      readAttachedImage({
        ...base,
        content: { images: [{ ...attachment, url: 'https://attacker.example/photo' }] },
      }),
    ).rejects.toThrow()
  })
  it('decrypts ciphertext and checks integrity before returning image data', async () => {
    const encrypted = await encryptAttachment(Uint8Array.from(PNG).buffer)
    const file = { ...encrypted.info, url: 'mxc://local/private' }
    const options = {
      ...base,
      encryptedEvent: true,
      content: { images: [{ file, info: attachment.info }] },
    }
    const result = await readAttachedImage({
      ...options,
      fetch: async () => new Response(encrypted.data),
    })
    expect(result.bytes).toEqual(PNG)
    await expect(
      readAttachedImage({ ...options, fetch: async () => new Response(PNG) }),
    ).rejects.toThrow()
    await expect(readAttachedImage({ ...base, encryptedEvent: true })).rejects.toThrow(
      'encryption information',
    )
  })
  it('supports image DMs and explicit carousel indexes', async () => {
    const options = { ...base, fetch: async () => new Response(PNG) }
    expect(
      (await readAttachedImage({ ...options, content: { msgtype: 'm.image', ...attachment } }))
        .imageCount,
    ).toBe(1)
    expect(
      (
        await readAttachedImage({
          ...options,
          content: { images: [attachment, attachment] },
          imageIndex: 1,
        })
      ).imageCount,
    ).toBe(2)
    await expect(readAttachedImage({ ...options, imageIndex: 2 })).rejects.toThrow('no image')
    await expect(readAttachedImage({ ...options, imageIndex: -1 })).rejects.toThrow()
    await expect(readAttachedImage({ ...options, content: {} })).rejects.toThrow('no image')
  })
  it('rejects non-images, failed downloads and oversized response bodies', async () => {
    await expect(
      readAttachedImage({
        ...base,
        fetch: async () =>
          new Response('<html>login</html>', { headers: { 'content-type': 'image/png' } }),
      }),
    ).rejects.toThrow('not a supported image')
    await expect(
      readAttachedImage({ ...base, fetch: async () => new Response('', { status: 403 }) }),
    ).rejects.toThrow('403')
    const options = {
      ...base,
      maxBytes: PNG.length,
      content: { images: [{ ...attachment, info: { ...attachment.info, size: 1 } }] },
    }
    await expect(
      readAttachedImage({
        ...options,
        fetch: async () => new Response(Buffer.alloc(PNG.length + 1)),
      }),
    ).rejects.toThrow('limit')
    await expect(
      readAttachedImage({
        ...options,
        fetch: async () => new Response(PNG, { headers: { 'content-length': '999999' } }),
      }),
    ).rejects.toThrow('limit')
  })
})

it('reads management image pixels from the raw encrypted event without losing its envelope', async () => {
  const encrypted = await encryptAttachment(
    PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength),
  )
  const raw = { type: 'm.room.encrypted', content: { algorithm: 'm.megolm.v1.aes-sha2' } }
  const decrypted = {
    type: 'm.room.message',
    sender: '@owner:local',
    content: {
      msgtype: 'm.text',
      body: 'Describe',
      images: [
        {
          file: { ...encrypted.info, url: 'mxc://local/image' },
          info: { mimetype: 'image/png', size: PNG.length, w: 1, h: 1 },
        },
      ],
    },
  }
  const getRawEvent = vi.fn(async () => raw)
  const decryptRoomEvent = vi.fn(async () => ({ raw: decrypted }))
  const getEvent = vi.fn(async () => decrypted)
  const receiver = {
    client: { getRawEvent, getEvent, crypto: { decryptRoomEvent } },
    options: {
      management: { roomId: '!private:local' },
      homeserverUrl: 'https://matrix.local',
      accessToken: 'test',
    },
    activity: { context: () => [] },
  } as unknown as HeardAgent
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(encrypted.data)),
  )
  try {
    const result = await HeardAgent.prototype.readImage.call(receiver, '!private:local', '$image')
    expect(Buffer.from(result.bytes)).toEqual(PNG)
    expect(getRawEvent).toHaveBeenCalledWith('!private:local', '$image')
    expect(decryptRoomEvent).toHaveBeenCalledTimes(1)
    expect(getEvent).not.toHaveBeenCalled()
    getRawEvent.mockResolvedValueOnce(decrypted as unknown as typeof raw)
    await expect(
      HeardAgent.prototype.readImage.call(receiver, '!private:local', '$plain'),
    ).rejects.toThrow('management images must be encrypted')
    await expect(
      HeardAgent.prototype.readImage.call(receiver, '!other:local', '$image'),
    ).rejects.toThrow('management images must be encrypted')
  } finally {
    vi.unstubAllGlobals()
  }
})
