import { describe, expect, it, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import {
  fetchPublic,
  getLinkPreview,
  parsePreview,
  previewUrl,
  publicAddress,
} from './link-preview'

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }))
vi.mock('node:https', () => ({ request: vi.fn() }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(lookup).mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as never)
})

it.each([
  '127.0.0.1',
  '10.1.2.3',
  '169.254.169.254',
  '192.168.0.1',
  '172.16.0.1',
  '100.64.0.1',
  '0.0.0.0',
  '224.1.1.1',
  '::1',
  '::ffff:127.0.0.1',
  'fc00::1',
  'fe80::1',
  '2001:db8::1',
])('blocks non-public address %s', (ip) => {
  expect(publicAddress(ip)).toBe(false)
})
it('accepts public addresses only', () => {
  expect(publicAddress('93.184.216.34')).toBe(true)
  expect(publicAddress('2606:4700:4700::1111')).toBe(true)
})
it.each(['file:///etc/passwd', 'https://user:password@example.com', 'http://example.com:6167'])(
  'rejects unsafe URL %s',
  (url) => {
    expect(() => previewUrl(url)).toThrow()
  },
)
it('extracts metadata safely and resolves relative images', () => {
  expect(
    parsePreview(
      '<title>Fallback</title><meta content="A &amp; B" property="og:title"><meta name="description" content="Description"><meta property="og:image" content="/photo.png">',
      'https://example.com/page',
    ),
  ).toEqual({
    url: 'https://example.com/page',
    title: 'A & B',
    description: 'Description',
    imageUrl: 'https://example.com/photo.png',
  })
  expect(parsePreview('<title>Fallback</title>', 'https://example.com').title).toBe('Fallback')
})
it('rejects any private DNS answer before opening a socket', async () => {
  vi.mocked(lookup).mockResolvedValue([
    { address: '93.184.216.34', family: 4 },
    { address: '127.0.0.1', family: 4 },
  ] as never)
  await expect(fetchPublic('https://example.com')).rejects.toThrow('private_address')
  expect(request).not.toHaveBeenCalled()
})

function respond(status: number, headers: Record<string, string>, body = '') {
  vi.mocked(request).mockImplementationOnce(((
    _url: unknown,
    options: {
      family: number
      lookup: (
        host: string,
        options: object,
        cb: (err: unknown, ip: string, family: number) => void,
      ) => void
    },
    callback: (res: unknown) => void,
  ) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => void }
    req.destroy = () => undefined
    req.end = () => {
      options.lookup('example.com', {}, (_error, ip, family) => {
        expect(ip).toBe('93.184.216.34')
        expect(family).toBe(options.family)
      })
      const res = new EventEmitter() as EventEmitter & {
        statusCode: number
        headers: object
        destroy: (error?: Error) => void
      }
      res.statusCode = status
      res.headers = headers
      res.destroy = (error) => {
        if (error) res.emit('error', error)
      }
      callback(res)
      if (body) res.emit('data', Buffer.from(body))
      res.emit('end')
      req.emit('close')
    }
    return req
  }) as never)
}

describe('bounded public fetch', () => {
  it('pins the approved address while fetching HTML', async () => {
    respond(200, { 'content-type': 'text/html' }, '<title>Page</title>')
    expect((await fetchPublic('https://example.com')).bytes.toString()).toContain('Page')
  })
  it('rechecks redirect destinations', async () => {
    respond(302, { location: 'https://127.0.0.1/private' })
    vi.mocked(lookup)
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
    await expect(fetchPublic('https://example.com')).rejects.toThrow('private_address')
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('rejects oversized responses and SVG images', async () => {
    respond(200, { 'content-type': 'text/html' }, 'x'.repeat(512 * 1024 + 1))
    await expect(fetchPublic('https://example.com')).rejects.toThrow('response_too_large')
    respond(200, { 'content-type': 'image/svg+xml' }, '<svg/>')
    await expect(fetchPublic('https://example.com/image', true)).rejects.toThrow(
      'unsupported_response',
    )
  })
})
it('keeps text metadata if image retrieval is blocked', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({
      bytes: Buffer.from(
        '<title>Hello</title><meta property="og:image" content="http://127.0.0.1/a">',
      ),
      type: 'text/html',
      url: 'https://example.com/',
    })
    .mockRejectedValueOnce(new Error('private_address'))
  expect(await getLinkPreview('https://example.com/', fetcher)).toEqual({
    url: 'https://example.com/',
    title: 'Hello',
    description: '',
  })
})

it('accepts images above 2 MiB but rejects streams above 10 MiB', async () => {
  respond(200, { 'content-type': 'image/jpeg' }, 'x'.repeat(3 * 1024 * 1024))
  expect((await fetchPublic('https://example.com/image', true)).bytes.length).toBe(3 * 1024 * 1024)
  respond(200, { 'content-type': 'image/jpeg' }, 'x'.repeat(10 * 1024 * 1024 + 1))
  await expect(fetchPublic('https://example.com/image', true)).rejects.toThrow('response_too_large')
})

function imageFetcher(bytes: Buffer) {
  return vi
    .fn()
    .mockResolvedValueOnce({
      bytes: Buffer.from('<title>Article</title><meta property="og:image" content="/photo">'),
      type: 'text/html',
      url: 'https://example.com/',
    })
    .mockResolvedValueOnce({ bytes, type: 'image/jpeg', url: 'https://example.com/photo' })
}

it('compresses a large sharing image into a bounded preview', async () => {
  const bytes = await sharp(randomBytes(1800 * 1800 * 3), {
    raw: { width: 1800, height: 1800, channels: 3 },
  })
    .png()
    .toBuffer()
  expect(bytes.length).toBeGreaterThan(2 * 1024 * 1024)
  const preview = await getLinkPreview('https://example.com/', imageFetcher(bytes))
  expect(preview.image?.startsWith('data:image/webp;base64,')).toBe(true)
  const output = Buffer.from(preview.image!.split(',')[1]!, 'base64')
  expect(output.length).toBeLessThanOrEqual(1024 * 1024)
  const metadata = await sharp(output).metadata()
  expect([metadata.width, metadata.height]).toEqual([1200, 1200])
  expect(metadata.exif).toBeUndefined()
})

it('does not upscale small images', async () => {
  const bytes = await sharp({ create: { width: 80, height: 40, channels: 3, background: 'red' } })
    .png()
    .toBuffer()
  const preview = await getLinkPreview('https://example.com/', imageFetcher(bytes))
  const metadata = await sharp(Buffer.from(preview.image!.split(',')[1]!, 'base64')).metadata()
  expect([metadata.width, metadata.height]).toEqual([80, 40])
})

it.each([
  Buffer.from('not an image'),
  Buffer.from('<svg width="10" height="10"></svg>'),
  Buffer.alloc(10 * 1024 * 1024 + 1),
])('keeps text for invalid or oversized images', async (bytes) => {
  const preview = await getLinkPreview('https://example.com/', imageFetcher(bytes))
  expect(preview.title).toBe('Article')
  expect(preview.image).toBeUndefined()
})

it('rejects images exceeding the decoded pixel limit', async () => {
  const bytes = await sharp({
    create: { width: 6400, height: 6400, channels: 3, background: 'red' },
  })
    .png()
    .toBuffer()
  const preview = await getLinkPreview('https://example.com/', imageFetcher(bytes))
  expect(preview.title).toBe('Article')
  expect(preview.image).toBeUndefined()
})
