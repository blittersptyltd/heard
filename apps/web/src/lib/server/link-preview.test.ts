import { describe, expect, it, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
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
