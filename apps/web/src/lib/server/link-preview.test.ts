import { describe, expect, it, vi, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import {
  clearPreviewMemo,
  describeFile,
  fetchPublic,
  fileName,
  formatBytes,
  getLinkPreview,
  memoised,
  parsePreview,
  parseReadable,
  previewUrl,
  publicAddress,
  readLink,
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
  it('cuts long pages at 512 KB (keeping their head) and rejects SVG images', async () => {
    respond(200, { 'content-type': 'text/html' }, `<title>Long</title>${'x'.repeat(600 * 1024)}`)
    const page = await fetchPublic('https://example.com')
    expect(page.bytes.length).toBe(512 * 1024)
    expect(page.bytes.toString()).toContain('<title>Long</title>')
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

describe('readable text for agents', () => {
  const page = `<html lang="en"><head><title>T</title>
    <meta property="og:site_name" content="Example News">
    <meta property="og:image" content="/hero.jpg">
    <meta property="article:published_time" content="2026-10-30T01:00:00Z">
    <script>steal()</script><style>p{}</style></head>
    <body><nav>Home Menu</nav><header>Banner</header>
    <article><h1>Big   news</h1><p>First 👩‍👩‍👧 paragraph.</p><ul><li><p>Nested item</p></li></ul>
    <form><input value="secret"></form></article><footer>Footer</footer></body></html>`

  it('prefers the article, drops scripts, navigation and forms, and keeps metadata', () => {
    const result = parseReadable(page, 'https://news.example/a')
    expect(result.text).toBe('Big news\n\nFirst 👩‍👩‍👧 paragraph.\n\nNested item')
    expect(result).toMatchObject({
      title: 'T',
      siteName: 'Example News',
      imageUrl: 'https://news.example/hero.jpg',
      lang: 'en',
      publishedAt: '2026-10-30T01:00:00Z',
      truncated: false,
    })
    expect(result.text).not.toMatch(/steal|Menu|Banner|Footer|secret/)
  })

  it('truncates to the limit on a character boundary and reports it', () => {
    const long = `<body><p>${'🔥'.repeat(2000)}</p></body>`
    const result = parseReadable(long, 'https://example.com', 501)
    expect(result.truncated).toBe(true)
    expect(result.text.length).toBe(500)
    expect(result.totalCharacters).toBe(4000)
    expect(parseReadable(long, 'https://example.com', 1_000_000).text.length).toBe(4000)
  })

  it('never fetches images and goes through the guarded fetcher', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      bytes: Buffer.from(page),
      type: 'text/html',
      url: 'https://news.example/final',
    })
    const result = await readLink('https://news.example/a', 8000, fetcher)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('https://news.example/a')
    expect(result.requestedUrl).toBe('https://news.example/a')
    expect(result.url).toBe('https://news.example/final')
  })

  it('clamps titles without splitting emoji', () => {
    const title = `${'a'.repeat(299)}👍🏽`
    expect(parsePreview(`<title>${title}</title>`, 'https://example.com').title).toBe(
      'a'.repeat(299),
    )
  })
})

describe('memoised', () => {
  beforeEach(() => clearPreviewMemo())
  it('reuses a result per account and URL, never across accounts, and retries failures', async () => {
    const load = vi.fn().mockResolvedValue('page')
    await memoised('preview', '@a:x', 'https://example.com', load, 0)
    await memoised('preview', '@a:x', 'https://example.com', load, 1000)
    expect(load).toHaveBeenCalledTimes(1)
    await memoised('preview', '@b:x', 'https://example.com', load, 1000)
    expect(load).toHaveBeenCalledTimes(2)
    await memoised('preview', '@a:x', 'https://example.com', load, 11 * 60 * 1000)
    expect(load).toHaveBeenCalledTimes(3)
    const failing = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockResolvedValue('ok')
    await expect(memoised('preview', '@a:x', 'https://slow.example', failing)).rejects.toThrow()
    await expect(memoised('preview', '@a:x', 'https://slow.example', failing)).resolves.toBe('ok')
  })
})

describe('file links', () => {
  it('describes a non-HTML answer from its headers without reading the body', async () => {
    respond(
      200,
      {
        'content-type': 'application/pdf',
        'content-length': '2516582',
        'content-disposition': `attachment; filename*=UTF-8''Annual%20report%20%F0%9F%93%88.pdf`,
      },
      '%PDF-1.7 secret contents',
    )
    const page = await fetchPublic('https://example.com/download?id=7')
    expect(page.bytes.length).toBe(0)
    expect(page.file).toEqual({
      name: 'Annual report 📈.pdf',
      type: 'application/pdf',
      size: 2516582,
    })
  })

  it('still refuses private addresses and failed responses for files', async () => {
    vi.mocked(lookup).mockResolvedValueOnce([{ address: '10.0.0.5', family: 4 }] as never)
    await expect(fetchPublic('https://intranet.example/report.pdf')).rejects.toThrow(
      'private_address',
    )
    respond(404, { 'content-type': 'application/pdf' })
    await expect(fetchPublic('https://example.com/missing.pdf')).rejects.toThrow(
      'unsupported_response',
    )
  })

  it('names files from the header, then the path, then the host, without control characters', () => {
    const url = new URL('https://example.com/files/Q3%20plan.docx')
    expect(fileName('inline; filename="budget.xlsx"', url)).toBe('budget.xlsx')
    expect(fileName('attachment; filename=notes.txt', url)).toBe('notes.txt')
    expect(fileName(undefined, url)).toBe('Q3 plan.docx')
    expect(fileName('attachment; filename="../\u0007evil"', url)).toBe('.. evil')
    expect(fileName(undefined, new URL('https://example.com/'))).toBe('example.com')
  })

  it('labels type and size for the card', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2516582)).toBe('2.4 MB')
    expect(describeFile({ name: 'a.pdf', type: 'application/pdf', size: 2516582 })).toBe(
      'PDF · 2.4 MB',
    )
    expect(describeFile({ name: 'a.png', type: 'image/png' })).toBe('Image (PNG)')
    expect(
      describeFile({
        name: 'a.docx',
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: 20480,
      }),
    ).toBe('Document · 20 KB')
    expect(describeFile({ name: 'a.bin', type: 'application/octet-stream' })).toBe('File')
  })

  it('previews a file as a card; an image link gets its own safe thumbnail', async () => {
    const png = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#123456' },
    })
      .png()
      .toBuffer()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        bytes: Buffer.alloc(0),
        type: 'application/pdf',
        url: 'https://example.com/r.pdf',
        file: { name: 'r.pdf', type: 'application/pdf', size: 1024 },
      })
      .mockResolvedValueOnce({
        bytes: Buffer.alloc(0),
        type: 'image/png',
        url: 'https://example.com/grid.png',
        file: { name: 'grid.png', type: 'image/png', size: png.length },
      })
      .mockResolvedValueOnce({ bytes: png, type: 'image/png', url: 'https://example.com/grid.png' })
    expect(await getLinkPreview('https://example.com/r.pdf', fetcher)).toEqual({
      url: 'https://example.com/r.pdf',
      title: 'r.pdf',
      description: 'PDF · 1.0 KB',
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    const image = await getLinkPreview('https://example.com/grid.png', fetcher)
    expect(image.title).toBe('grid.png')
    expect(image.image).toMatch(/^data:image\/webp;base64,/)
    expect(fetcher).toHaveBeenLastCalledWith('https://example.com/grid.png', true)
  })

  it('tells agents a file is not readable and returns only its metadata', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({
      bytes: Buffer.alloc(0),
      type: 'text/plain',
      url: 'https://example.com/notes.txt',
      file: { name: 'notes.txt', type: 'text/plain', size: 300 },
    })
    const result = await readLink('https://example.com/notes.txt', 8000, fetcher)
    expect(result).toMatchObject({
      readable: false,
      text: '',
      truncated: false,
      totalCharacters: 0,
      title: 'notes.txt',
      description: 'Text file · 300 B',
      file: { name: 'notes.txt', type: 'text/plain', size: 300 },
    })
    expect(result.note).toContain('does not read file contents')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})

describe('YouTube previews', () => {
  const id = '6kadyV1GkcE'
  it.each([
    `https://youtu.be/${id}?si=share&t=42`,
    `https://www.youtube.com/watch?v=${id}&t=42`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://music.youtube.com/watch?v=${id}`,
    `https://youtube.com/shorts/${id}`,
    `https://youtube.com/live/${id}`,
    `https://www.youtube-nocookie.com/embed/${id}`,
  ])('gets metadata without scraping the watch page for %s', async (url) => {
    const bytes = await sharp({
      create: { width: 480, height: 360, channels: 3, background: '#123456' },
    })
      .jpeg()
      .toBuffer()
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        bytes: Buffer.from(
          JSON.stringify({
            type: 'video',
            title: 'A video title',
            author_name: 'The channel',
            html: '<iframe src="https://evil.test" />',
            thumbnail_url: 'http://127.0.0.1/private',
          }),
        ),
        type: 'application/json',
        url: 'https://www.youtube.com/oembed',
      })
      .mockResolvedValueOnce({
        bytes,
        type: 'image/jpeg',
        url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      })
    const preview = await getLinkPreview(url, fetcher)
    expect(preview).toMatchObject({
      url,
      title: 'A video title',
      description: 'The channel',
      image: expect.stringMatching(/^data:image\/webp;base64,/),
    })
    expect(fetcher).toHaveBeenNthCalledWith(
      1,
      `https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D${id}&format=json`,
      'json',
    )
    expect(fetcher).toHaveBeenNthCalledWith(2, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, true)
    expect(preview).not.toHaveProperty('html')
  })
  it.each([
    'https://youtube.com.evil.test/watch?v=6kadyV1GkcE',
    'https://notyoutube.com/watch?v=6kadyV1GkcE',
    'https://youtu.be/invalid',
    'https://youtube.com/@channel',
    'https://youtube.com/playlist?list=123',
  ])('leaves non-video or spoofed URL %s on the regular path', async (url) => {
    const fetcher = vi
      .fn()
      .mockResolvedValue({
        bytes: Buffer.from('<title>Regular page</title>'),
        type: 'text/html',
        url,
      })
    expect((await getLinkPreview(url, fetcher)).title).toBe('Regular page')
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url)
  })
  it('keeps a useful fallback when YouTube is unavailable', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('unsupported_response'))
    expect(await getLinkPreview(`https://youtu.be/${id}`, fetcher)).toEqual({
      url: `https://youtu.be/${id}`,
      title: 'YouTube video',
      description: '',
    })
  })
  it('clamps provider text and keeps the title when the thumbnail fails', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({
        bytes: Buffer.from(
          JSON.stringify({ type: 'video', title: '😀'.repeat(300), author_name: 'x'.repeat(700) }),
        ),
        type: 'application/json',
        url: 'https://www.youtube.com/oembed',
      })
      .mockRejectedValueOnce(new Error('bad_image'))
    const preview = await getLinkPreview(`https://youtu.be/${id}`, fetcher)
    expect(preview.title).toBe('😀'.repeat(150))
    expect(preview.description).toHaveLength(600)
    expect(preview).not.toHaveProperty('image')
  })
  it('fetches bounded JSON through the same public-address and redirect checks', async () => {
    respond(200, { 'content-type': 'application/json' }, '{"title":"Video"}')
    expect((await fetchPublic('https://www.youtube.com/oembed', 'json')).bytes.toString()).toBe(
      '{"title":"Video"}',
    )
    respond(200, { 'content-type': 'text/html' }, '<title>Consent page</title>')
    await expect(fetchPublic('https://www.youtube.com/oembed', 'json')).rejects.toThrow(
      'unsupported_response',
    )
    respond(200, { 'content-type': 'application/json' }, 'x'.repeat(65 * 1024))
    await expect(fetchPublic('https://www.youtube.com/oembed', 'json')).rejects.toThrow(
      'response_too_large',
    )
    respond(302, { location: 'http://127.0.0.1/private' })
    vi.mocked(lookup)
      .mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }] as never)
      .mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }] as never)
    await expect(fetchPublic('https://www.youtube.com/oembed', 'json')).rejects.toThrow(
      'private_address',
    )
  })
})
