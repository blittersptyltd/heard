import 'server-only'
import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { request as httpRequest } from 'node:http'
import { load } from 'cheerio'
import ipaddr from 'ipaddr.js'
import sharp from 'sharp'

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

/** Resolve once, validate every answer, then pin the socket to that address (including redirects). */
export async function fetchPublic(
  input: string,
  image = false,
  redirects = 0,
): Promise<{ bytes: Buffer; type: string; url: string }> {
  if (redirects > 3) throw new Error('too_many_redirects')
  const url = previewUrl(input)
  const hostname = url.hostname.replace(/^\[|\]$/g, '')
  const addresses = await lookup(hostname, { all: true })
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address)))
    throw new Error('private_address')
  const address = addresses[0]!
  const limit = image ? MAX_SOURCE_IMAGE_BYTES : 512 * 1024
  // Node's streaming HTTP API needs an event adapter; no cookies or caller headers are forwarded.
  const result = await new Promise<{ bytes: Buffer; type: string; location?: string }>(
    (resolve, reject) => {
      const req = (url.protocol === 'https:' ? request : httpRequest)(
        url,
        {
          agent: false,
          family: address.family,
          lookup: (_hostname, _options, callback) =>
            callback(null, address.address, address.family),
          headers: {
            'User-Agent': 'heard-link-preview/1.0',
            Accept: image ? 'image/*' : 'text/html',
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
          const allowed = image
            ? ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
            : ['text/html', 'application/xhtml+xml']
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
            if (size > limit) res.destroy(new Error('response_too_large'))
            else chunks.push(chunk)
          })
          res.on('error', reject)
          res.on('end', () => resolve({ bytes: Buffer.concat(chunks), type }))
        },
      )
      const timer = setTimeout(() => req.destroy(new Error('preview_timeout')), 5000)
      req.on('close', () => clearTimeout(timer))
      req.on('error', reject)
      req.end()
    },
  )
  if (result.location) return fetchPublic(new URL(result.location, url).href, image, redirects + 1)
  return { ...result, url: url.href }
}

export function parsePreview(html: string, url: string) {
  const $ = load(html)
  const meta = (name: string) =>
    $(`meta[property="${name}"], meta[name="${name}"]`).first().attr('content')?.trim() ?? ''
  const title = (
    meta('og:title') ||
    meta('twitter:title') ||
    $('title').first().text().trim() ||
    new URL(url).hostname
  ).slice(0, 300)
  const description = (
    meta('og:description') ||
    meta('twitter:description') ||
    meta('description')
  ).slice(0, 600)
  const rawImage = meta('og:image') || meta('twitter:image')
  let imageUrl: string | undefined
  try {
    if (rawImage) imageUrl = previewUrl(new URL(rawImage, url).href).href
  } catch {
    /* Metadata can be malformed; keep the text preview. */
  }
  return { url, title, description, imageUrl }
}

export async function getLinkPreview(url: string, fetcher = fetchPublic) {
  const page = await fetcher(url)
  const { imageUrl, ...metadata } = parsePreview(page.bytes.toString('utf8'), page.url)
  let image: string | undefined
  if (imageUrl) {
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
      image = `data:image/webp;base64,${thumbnail.toString('base64')}`
    } catch {
      /* A missing/blocked image must not discard the page title. */
    }
  }
  return { ...metadata, ...(image ? { image } : {}) }
}
