import 'server-only'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { request as httpRequest } from 'node:http'
import { load } from 'cheerio'
import ipaddr from 'ipaddr.js'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { z } from 'zod'

// Server code must not import @heard/core: it pulls in a second matrix-js-sdk entrypoint.
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Whole characters only, at most `maxLength` UTF-16 code units (mirrors @heard/core). */
export function clampGraphemes(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text
  let out = ''
  for (const { segment } of segmenter.segment(text)) {
    if (out.length + segment.length > maxLength) break
    out += segment
  }
  return out
}

const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024
const MAX_PREVIEW_IMAGE_BYTES = 1024 * 1024

export function previewUrl(input: string): URL {
  if (input.length > 2048) throw new Error('unsupported_url')
  const url = new URL(input.trim())
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port)
    throw new Error('unsupported_url')
  url.hash = ''
  return url
}

export function publicAddress(address: string): boolean {
  try {
    return ipaddr.parse(address).range() === 'unicast'
  } catch {
    return false
  }
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const HTML_TYPES = ['text/html', 'application/xhtml+xml']

/** What a link to a file (PDF, image, document…) tells us from its response headers alone. */
export interface LinkedFile {
  name: string
  type: string
  size?: number
}

/** The file name from Content-Disposition, else the last path segment, else the host. */
export function fileName(disposition: string | undefined, url: URL): string {
  let name = ''
  const encoded = disposition?.match(/filename\*\s*=\s*utf-8''([^;]+)/i)?.[1]
  const plain = disposition?.match(/filename\s*=\s*(?:"([^"]*)"|([^;]+))/i)
  try {
    name = encoded ? decodeURIComponent(encoded.trim()) : (plain?.[1] ?? plain?.[2] ?? '').trim()
  } catch {
    name = ''
  }
  if (!name) {
    const segment = url.pathname.split('/').filter(Boolean).at(-1) ?? ''
    try {
      name = decodeURIComponent(segment)
    } catch {
      name = segment
    }
  }
  name = name
    .replace(/[\u0000-\u001f\u007f/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return clampGraphemes(name || url.hostname, 200)
}

const FILE_KINDS: [RegExp, string][] = [
  [/^application\/pdf$/, 'PDF'],
  [/^image\//, 'Image'],
  [/^video\//, 'Video'],
  [/^audio\//, 'Audio'],
  [/^text\/(plain|markdown)$/, 'Text file'],
  [/^text\/csv$|spreadsheet|ms-excel/, 'Spreadsheet'],
  [/presentation|powerpoint/, 'Presentation'],
  [/wordprocessing|msword|opendocument\.text|rtf/, 'Document'],
  [/zip|x-tar|gzip|x-7z|x-rar/, 'Archive'],
  [/json|xml/, 'Data file'],
]

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = size / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/** "PDF · 1.2 MB": a short, human label for a file card. */
export function describeFile(file: LinkedFile): string {
  const kind = FILE_KINDS.find(([pattern]) => pattern.test(file.type))?.[1] ?? 'File'
  const label = kind === 'Image' ? `Image (${file.type.slice(6).toUpperCase()})` : kind
  return file.size === undefined ? label : `${label} · ${formatBytes(file.size)}`
}

/**
 * Resolve once, validate every answer, then pin the socket to that address (including redirects).
 * In page mode a non-HTML answer is not read: only its headers describe the file.
 */
export async function fetchPublic(
  input: string,
  image: boolean | 'json' = false,
  redirects = 0,
): Promise<{ bytes: Buffer; type: string; url: string; file?: LinkedFile }> {
  if (redirects > 3) throw new Error('too_many_redirects')
  const url = previewUrl(input)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = await lookup(hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw new Error('private_address')
  const address = addresses[0]!
  const limit = image === true ? MAX_SOURCE_IMAGE_BYTES : image === 'json' ? 64 * 1024 : 512 * 1024
  // Node's streaming HTTP API needs an event adapter; no cookies or caller headers are forwarded.
  const result = await new Promise<{
    bytes: Buffer
    type: string
    location?: string
    file?: LinkedFile
  }>((resolve, reject) => {
    const req = (url.protocol === 'https:' ? request : httpRequest)(
      url,
      {
        agent: false,
        family: address.family,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
        headers: {
          'User-Agent': 'heard-link-preview/1.0',
          Accept:
            image === true
              ? 'image/*'
              : image === 'json'
                ? 'application/json'
                : 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.destroy()
          resolve({ bytes: Buffer.alloc(0), type: '', location: res.headers.location })
          return
        }
        const type = (res.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase()
        if (!image && status === 200 && !HTML_TYPES.includes(type)) {
          // A file: never download it. Its headers give the name, type and size.
          res.destroy()
          const length = Number(res.headers['content-length'])
          const file: LinkedFile = {
            name: fileName(res.headers['content-disposition'], url),
            type: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(type) ? type : 'application/octet-stream',
            ...(Number.isSafeInteger(length) && length >= 0 ? { size: length } : {}),
          }
          resolve({ bytes: Buffer.alloc(0), type: file.type, file })
          return
        }
        const allowed =
          image === true
            ? IMAGE_TYPES
            : image === 'json'
              ? ['application/json', 'application/json+oembed']
              : HTML_TYPES
        if (
          status !== 200 ||
          !allowed.includes(type) ||
          (res.headers['content-encoding'] && res.headers['content-encoding'] !== 'identity')
        ) {
          res.destroy()
          reject(new Error('unsupported_response'))
          return
        }
        let size = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size <= limit) {
            chunks.push(chunk)
            return
          }
          // Images and JSON must be whole. A long page is cut at the limit: its <head> metadata and
          // opening text are what a preview or reader needs, and memory stays bounded.
          if (image) {
            res.destroy(new Error('response_too_large'))
            return
          }
          chunks.push(chunk.subarray(0, chunk.length - (size - limit)))
          res.destroy()
          resolve({ bytes: Buffer.concat(chunks), type })
        })
        res.on('error', reject)
        res.on('end', () => resolve({ bytes: Buffer.concat(chunks), type }))
      },
    )
    const timer = setTimeout(() => req.destroy(new Error('preview_timeout')), 5000)
    req.on('close', () => clearTimeout(timer))
    req.on('error', reject)
    req.end()
  })
  if (result.location) return fetchPublic(new URL(result.location, url).href, image, redirects + 1)
  return { ...result, url: url.href }
}

type Page = ReturnType<typeof load>

export function parsePreview(html: string | Page, url: string) {
  const $ = typeof html === 'string' ? load(html) : html
  const meta = (name: string) =>
    $(`meta[property="${name}"], meta[name="${name}"]`).first().attr('content')?.trim() ?? ''
  // Whole characters only: an emoji is never cut in half at the schema limit.
  const title = clampGraphemes(
    (
      meta('og:title') ||
      meta('twitter:title') ||
      $('title').first().text().trim() ||
      new URL(url).hostname
    ).replace(/\s+/g, ' '),
    300,
  )
  const description = clampGraphemes(
    (meta('og:description') || meta('twitter:description') || meta('description')).replace(
      /\s+/g,
      ' ',
    ),
    600,
  )
  const rawImage = meta('og:image') || meta('twitter:image')
  let imageUrl: string | undefined
  try {
    if (rawImage) imageUrl = previewUrl(new URL(rawImage, url).href).href
  } catch {
    /* Metadata can be malformed; keep the text preview. */
  }
  return { url, title, description, imageUrl }
}

/** A small webp data URL for a public image, or undefined when it cannot be made safely. */
async function thumbnailOf(imageUrl: string, fetcher: typeof fetchPublic) {
  try {
    const result = await fetcher(imageUrl, true)
    if (result.bytes.length > MAX_SOURCE_IMAGE_BYTES) throw new Error('response_too_large')
    // Decode only the first frame, bound pixel allocation, and strip source metadata.
    const processor = sharp(result.bytes, { limitInputPixels: 40_000_000, animated: false })
    const source = await processor.metadata()
    if (!['jpeg', 'png', 'webp', 'gif'].includes(source.format ?? ''))
      throw new Error('unsupported_image')
    const thumbnail = await processor
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .timeout({ seconds: 5 })
      .toBuffer()
    if (thumbnail.length > MAX_PREVIEW_IMAGE_BYTES) throw new Error('preview_too_large')
    return `data:image/webp;base64,${thumbnail.toString('base64')}`
  } catch {
    /* A missing/blocked image must not discard the page title. */
    return undefined
  }
}

/** Only known video URL shapes; never interpret an arbitrary host as a YouTube endpoint. */
export function youtubeVideoId(input: string): string | undefined {
  const url = previewUrl(input)
  const host = url.hostname.toLowerCase()
  let id: string | undefined
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = /^\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  } else if (
    [
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtube-nocookie.com',
      'www.youtube-nocookie.com',
    ].includes(host)
  ) {
    id =
      url.pathname === '/watch'
        ? (url.searchParams.get('v') ?? undefined)
        : /^\/(?:shorts|live|embed|v)\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : undefined
}

const YOUTUBE_METADATA = z.object({
  type: z.literal('video'),
  title: z.string().trim().min(1),
  author_name: z.string().optional(),
})

async function youtubePreview(url: string, id: string, fetcher: typeof fetchPublic) {
  const endpoint = new URL('https://www.youtube.com/oembed')
  endpoint.searchParams.set('url', `https://www.youtube.com/watch?v=${id}`)
  endpoint.searchParams.set('format', 'json')
  let title = 'YouTube video'
  let description = ''
  try {
    const response = await fetcher(endpoint.href, 'json')
    const metadata = YOUTUBE_METADATA.parse(JSON.parse(response.bytes.toString('utf8')))
    title = clampGraphemes(metadata.title.replace(/\s+/g, ' '), 300)
    description = clampGraphemes((metadata.author_name ?? '').replace(/\s+/g, ' ').trim(), 600)
  } catch {
    // Restricted/deleted videos or a temporary provider failure still leave a usable link.
  }
  // Fixed provider URL derived only from a validated ID, never provider HTML or an iframe.
  const image = await thumbnailOf(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`, fetcher)
  return { url: previewUrl(url).href, title, description, ...(image ? { image } : {}) }
}

export async function getLinkPreview(url: string, fetcher = fetchPublic) {
  const videoId = youtubeVideoId(url)
  if (videoId) return youtubePreview(url, videoId, fetcher)
  const page = await fetcher(url)
  if (page.file) {
    // A file card: its name, type and size. An image link may carry its own thumbnail.
    const image = IMAGE_TYPES.includes(page.file.type)
      ? await thumbnailOf(page.url, fetcher)
      : undefined
    return {
      url: page.url,
      title: page.file.name,
      description: describeFile(page.file),
      ...(image ? { image } : {}),
    }
  }
  const { imageUrl, ...metadata } = parsePreview(page.bytes.toString('utf8'), page.url)
  const image = imageUrl ? await thumbnailOf(imageUrl, fetcher) : undefined
  return { ...metadata, ...(image ? { image } : {}) }
}

// Per-instance memo keyed by account + URL, so retries and repeat sends do not refetch the
// third party. Scoping by account avoids a cross-user timing signal about who shared what.
const MEMO_TTL_MS = 10 * 60 * 1000
const MEMO_MAX = 200
const memo = new Map<string, { at: number; value: Promise<unknown> }>()

export function memoised<T>(
  scope: string,
  userId: string,
  url: string,
  load: () => Promise<T>,
  now = Date.now(),
): Promise<T> {
  const key = createHash('sha256').update(`${scope}\n${userId}\n${url}`).digest('hex')
  const hit = memo.get(key)
  if (hit && now - hit.at < MEMO_TTL_MS) return hit.value as Promise<T>
  memo.delete(key)
  const value = load()
  // Failures are not cached: a page that times out once can be retried.
  value.catch(() => memo.delete(key))
  if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!)
  memo.set(key, { at: now, value })
  return value
}

export function clearPreviewMemo() {
  memo.clear()
}

export const READ_LINK_DEFAULT_CHARS = 8000
export const READ_LINK_MAX_CHARS = 20_000
const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,figcaption,td,th,dt,dd'
const NOISE =
  'script,style,noscript,template,svg,canvas,iframe,object,embed,form,button,input,select,textarea,nav,header,footer,aside,[hidden],[aria-hidden="true"]'

/** Readable text for an agent: the main article when marked up, as plain paragraphs. */
export function parseReadable(html: string, url: string, maxChars = READ_LINK_DEFAULT_CHARS) {
  const $ = load(html)
  const { imageUrl, ...preview } = parsePreview($, url)
  const meta = (name: string) =>
    $(`meta[property="${name}"], meta[name="${name}"]`).first().attr('content')?.trim() ?? ''
  const siteName = clampGraphemes(meta('og:site_name'), 200)
  const lang = ($('html').attr('lang') ?? '').trim().slice(0, 35)
  const publishedAt = meta('article:published_time').slice(0, 64)
  $(NOISE).remove()
  const root = [$('article').first(), $('main, [role="main"]').first(), $('body').first()].find(
    (node) => node.length && node.text().trim(),
  )
  const blocks: string[] = []
  root?.find(BLOCKS).each((_, element) => {
    const node = $(element)
    if (node.find(BLOCKS).length) return
    const text = node.text().replace(/\s+/g, ' ').trim()
    if (text) blocks.push(text)
  })
  if (!blocks.length && root) {
    const text = root.text().replace(/\s+/g, ' ').trim()
    if (text) blocks.push(text)
  }
  const full = blocks.join('\n\n')
  const limit = Math.min(Math.max(500, Math.floor(maxChars)), READ_LINK_MAX_CHARS)
  const text = clampGraphemes(full, limit)
  return {
    ...preview,
    ...(siteName ? { siteName } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(lang ? { lang } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    text,
    truncated: text.length < full.length,
    totalCharacters: full.length,
  }
}

/** Fetch one public page (no images, no scripts) and return its readable content. */
export async function readLink(
  url: string,
  maxChars = READ_LINK_DEFAULT_CHARS,
  fetcher = fetchPublic,
) {
  const page = await fetcher(url)
  if (page.file) {
    const description = describeFile(page.file)
    return {
      requestedUrl: url,
      url: page.url,
      title: page.file.name,
      description,
      text: '',
      truncated: false,
      totalCharacters: 0,
      readable: false,
      file: page.file,
      note: `This link is a file (${description}), not a web page. heard does not read file contents, so only its name, type and size are known.`,
    }
  }
  return {
    requestedUrl: url,
    readable: true,
    ...parseReadable(page.bytes.toString('utf8'), page.url, maxChars),
  }
}
