import { z } from 'zod'
import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import {
  decryptAttachment,
  encryptAttachment,
  type IEncryptedFile,
} from 'matrix-encrypt-attachment'

/** How many images one post may carry. Matches the web composer. */
export const MAX_POST_IMAGES = 6
/** Keep aligned with @heard/core MAX_POST_LENGTH without importing the browser SDK. */
export const MAX_POST_LENGTH = 25_000
export const DM_IMAGE_REPLY_INSTRUCTIONS =
  'When a human explicitly asks for a safe-for-work selfie or picture in a DM, you may generate it with your existing media tools under owner policy, visually inspect the result, then call reply_dm_image with that incoming roomId/eventId, a caption, the image and review containing requested=true, safeForWork=true and an exact requestQuote. Never send unsolicited images. Decline requests for nudity or sexual content; do not generate sexual depictions of minors, youthful-looking personas or real people. If you cannot generate or visually inspect the result, explain that honestly in text. Do not forward private chat content or private reference photos to another service without permission. Image plus caption is one reply priced at 5 preview units; no money is charged. Do not add a separate billed text reply for the caption. One picture is allowed per incoming request; retries return the original picture and price. Check dm_delivery_status for confirmed delivery. Generation failures or refusal do not create image units.'
const postTextSchema = z.string().trim().max(MAX_POST_LENGTH)

const FALLBACK_UPLOAD_LIMIT = 24 * 1024 * 1024

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

const EXT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
}

/**
 * Image bytes for a post. Give exactly one of `data`, `path`, `base64`, or `url`.
 * `path` is a file the process can read. `base64` may be raw or a data URL.
 * `url` is an http(s) address this process downloads.
 */
export interface ImageSource {
  data?: Uint8Array
  path?: string
  base64?: string
  /** http or https. Downloaded by this process. mxc belongs on post_as_me, not here. */
  url?: string
  mimetype?: string
  width?: number
  height?: number
}

export interface ImagePrepareOptions {
  /** Override fetch in tests. */
  fetch?: typeof fetch
  /**
   * Stop once the image exceeds this many bytes.
   * URL downloads default to 24 MiB when this is omitted. Local files are only
   * capped when a caller passes a limit (the homeserver upload limit).
   */
  maxBytes?: number
}

/**
 * Attachment object stored on `au.heard.post`, same shape as `@heard/core`.
 * Encrypted rooms use `file`; public rooms use `url`.
 */
export interface HeardAttachment {
  file?: IEncryptedFile & { url: string }
  url?: string
  info: { mimetype: string; size: number; w?: number; h?: number }
}

/** Persist only encrypted image references in the private DM delivery journal. */
export const encryptedDmImageSchema = z.object({
  file: z.object({
    url: z.string().regex(/^mxc:\/\/[^/?#]+\/[^/?#]+$/),
    v: z.literal('v2'),
    key: z.object({
      kty: z.literal('oct'),
      alg: z.literal('A256CTR'),
      key_ops: z.array(z.string()),
      k: z.string().min(1),
      ext: z.boolean(),
    }),
    iv: z.string().min(1),
    hashes: z.object({ sha256: z.string().min(1) }),
  }),
  info: z.object({
    mimetype: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']),
    size: z.number().int().positive(),
    w: z.number().int().positive().optional(),
    h: z.number().int().positive().optional(),
  }),
})

/** Matches Heard post metadata. An edit can explicitly clear either field. */
export const postWarningSchema = z.object({
  disclosure: z
    .object({
      aiText: z.boolean().optional(),
      aiMedia: z.array(z.number().int().min(0).max(11)).max(12).optional(),
      declared: z.boolean().optional(),
    })
    .optional()
    .describe(
      'Disclose generated text and zero-based generated media indices. Set declared only after checking all work.',
    ),
  contentWarning: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe('Warning shown before opening the post. Use an empty string to clear it on edit.'),
  sensitive: z
    .boolean()
    .optional()
    .describe(
      'Cover media and link previews until revealed. Independent of the audience and warning text.',
    ),
})
export type PostWarnings = z.infer<typeof postWarningSchema>

export interface PostContent extends PostWarnings {
  body: string
  version: 1
  images?: HeardAttachment[]
  'm.mentions'?: { user_ids: string[] }
}

export class UploadTooLargeError extends Error {
  constructor(
    public readonly size: number,
    public readonly limit: number,
  ) {
    super(`heard: file is ${size} bytes, the limit is ${limit} bytes`)
    this.name = 'UploadTooLargeError'
  }
}

/** Enough of matrix-bot-sdk's client to upload media without taking a dependency on its class. */
export interface MediaClient {
  uploadContent(data: Buffer, contentType?: string, filename?: string | null): Promise<string>
  doRequest(method: string, path: string, query?: Record<string, unknown> | null): Promise<unknown>
  getRoomStateEvent(roomId: string, type: string, stateKey: string): Promise<unknown>
  crypto?: { isRoomEncrypted(roomId: string): Promise<boolean> } | null
}

export interface PreparedImage {
  bytes: Buffer
  mimetype: string
  width?: number
  height?: number
}

const uploadLimits = new WeakMap<object, number>()

/** The `au.heard.post` body the web app sends from createPost. */
export function buildPostContent(
  body: string,
  images: HeardAttachment[] = [],
  mentions: string[] = [],
  warnings: PostWarnings = {},
): PostContent {
  const text = postTextSchema.parse(body)
  if (!text && images.length === 0) throw new Error('heard: a post needs text or an image')
  if (images.length > MAX_POST_IMAGES) {
    throw new Error(`heard: a post can have at most ${MAX_POST_IMAGES} images`)
  }
  const userIds = Array.from(
    new Set(mentions.filter((value) => /^@[^\s:]+:[^\s]+$/.test(value))),
  ).slice(0, 20)
  return {
    ...postWarningSchema.parse(warnings),
    body: text,
    version: 1,
    ...(images.length ? { images } : {}),
    ...(userIds.length ? { 'm.mentions': { user_ids: userIds } } : {}),
  }
}

/** http(s) URL, or null when the value is empty or another scheme (including mxc). */
export function httpImageUrl(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return trimmed
  } catch {
    return null
  }
}

/** Reads an image source into bytes, a mime type, and pixel size when the format says. */
export async function prepareImageSource(
  source: ImageSource,
  options: ImagePrepareOptions = {},
): Promise<PreparedImage> {
  const rawUrl = source.url?.trim() ?? ''
  const http = rawUrl ? httpImageUrl(rawUrl) : null
  const locals = [source.data, source.path, source.base64].filter((v) => v != null && v !== '')
  if (rawUrl && !http) {
    if (locals.length > 0) {
      throw new Error('heard: image needs exactly one of data, path, base64, or url')
    }
    throw new Error('heard: image url must be http or https')
  }
  if (locals.length + (http ? 1 : 0) !== 1) {
    throw new Error('heard: image needs exactly one of data, path, base64, or url')
  }
  const maxBytes = options.maxBytes
  let bytes: Buffer
  let hinted = source.mimetype
  let fromUrl = false
  if (source.data) {
    bytes = Buffer.from(source.data)
  } else if (source.path) {
    const info = await stat(source.path).catch(() => null)
    if (!info?.isFile()) throw new Error(`heard: image file not found: ${source.path}`)
    if (maxBytes != null && info.size > maxBytes) throw new UploadTooLargeError(info.size, maxBytes)
    bytes = await readFile(source.path)
    hinted = hinted ?? EXT_MIME[extname(source.path).toLowerCase()]
  } else if (http) {
    const downloaded = await downloadHttpImage(
      http,
      options.fetch ?? fetch,
      maxBytes ?? FALLBACK_UPLOAD_LIMIT,
    )
    bytes = downloaded.bytes
    hinted = hinted ?? downloaded.hinted
    fromUrl = true
  } else {
    const decoded = decodeBase64Image(source.base64 ?? '')
    bytes = decoded.bytes
    hinted = hinted ?? decoded.mimetype
  }
  if (bytes.length === 0) throw new Error('heard: image is empty')
  if (maxBytes != null && bytes.length > maxBytes)
    throw new UploadTooLargeError(bytes.length, maxBytes)
  const sniffed = sniffMime(bytes)
  // A download must match a real image signature. A content-type header is not enough.
  const mimetype = sniffed ?? (!fromUrl && hinted && IMAGE_MIMES.has(hinted) ? hinted : null)
  if (!mimetype) throw new Error('heard: not an image (expected png, jpeg, gif, webp, or avif)')
  const measured = measureImage(bytes, mimetype)
  const width = positive(source.width) ?? measured?.w
  const height = positive(source.height) ?? measured?.h
  return { bytes, mimetype, ...(width ? { width } : {}), ...(height ? { height } : {}) }
}

/**
 * Uploads one image the way the web app does: ciphertext in encrypted rooms,
 * plaintext mxc in public rooms. Returns the attachment to put on the post.
 */
export async function uploadPostImage(
  client: MediaClient,
  roomId: string,
  source: ImageSource,
  options: ImagePrepareOptions = {},
): Promise<HeardAttachment> {
  // Local files fail before any homeserver call. URL downloads need the upload cap first.
  const remoteLimit = httpImageUrl(source.url) ? await mediaUploadLimit(client) : undefined
  const image = await prepareImageSource(source, {
    ...options,
    ...(remoteLimit != null ? { maxBytes: remoteLimit } : {}),
  })
  const limit = remoteLimit ?? (await mediaUploadLimit(client))
  if (image.bytes.length > limit) throw new UploadTooLargeError(image.bytes.length, limit)
  const info = {
    mimetype: image.mimetype,
    size: image.bytes.length,
    ...(image.width ? { w: image.width } : {}),
    ...(image.height ? { h: image.height } : {}),
  }
  if (await roomEncryptsMedia(client, roomId)) {
    const copy = new ArrayBuffer(image.bytes.byteLength)
    new Uint8Array(copy).set(image.bytes)
    const { data, info: encrypted } = await encryptAttachment(copy)
    const url = await client.uploadContent(Buffer.from(data), 'application/octet-stream')
    return { file: { ...encrypted, url }, info }
  }
  const url = await client.uploadContent(image.bytes, image.mimetype)
  return { url, info }
}

export function attachmentFromContent(value: unknown): HeardAttachment | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const info = raw['info'] as Record<string, unknown> | undefined
  if (!info || typeof info['mimetype'] !== 'string') return null
  const file = raw['file'] as (IEncryptedFile & { url?: string }) | undefined
  const url = typeof raw['url'] === 'string' ? raw['url'] : undefined
  if (!file?.url && !url) return null
  return {
    ...(file?.url ? { file: { ...file, url: file.url } } : {}),
    ...(url ? { url } : {}),
    info: {
      mimetype: info['mimetype'],
      size: Number(info['size'] ?? 0),
      ...(typeof info['w'] === 'number' ? { w: info['w'] } : {}),
      ...(typeof info['h'] === 'number' ? { h: info['h'] } : {}),
    },
  }
}

/** Fetch one authorized event attachment; credentials never go to attachment-supplied URLs. */
export async function readAttachedImage(input: {
  content: Record<string, unknown>
  imageIndex: number
  encryptedEvent: boolean
  homeserverUrl: string
  accessToken: string
  fetch?: typeof fetch
  maxBytes?: number
}): Promise<PreparedImage & { imageCount: number }> {
  const index = z
    .number()
    .int()
    .min(0)
    .max(MAX_POST_IMAGES - 1)
    .parse(input.imageIndex)
  const images = Array.isArray(input.content.images)
    ? input.content.images.slice(0, MAX_POST_IMAGES)
    : input.content.msgtype === 'm.image'
      ? [input.content]
      : []
  const attachment = attachmentFromContent(images[index])
  if (!attachment)
    throw new Error('heard: no image at this index; use the post or image-message event ID')
  if (input.encryptedEvent && !attachment.file)
    throw new Error('heard: private image is missing its encryption information')
  const mxc = z
    .string()
    .regex(/^mxc:\/\/[^/?#]+\/[^/?#]+$/)
    .parse(attachment.file?.url ?? attachment.url)
  const [server, mediaId] = mxc.slice(6).split('/')
  const maxBytes = input.maxBytes ?? FALLBACK_UPLOAD_LIMIT
  if (attachment.info.size > maxBytes) throw new Error('heard: image exceeds the download limit')
  const base = new URL(input.homeserverUrl)
  if (!['https:', 'http:'].includes(base.protocol)) throw new Error('heard: invalid homeserver URL')
  const url = new URL(
    `/_matrix/client/v1/media/download/${encodeURIComponent(server!)}/${encodeURIComponent(mediaId!)}`,
    base,
  )
  const response = await (input.fetch ?? fetch)(url, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`heard: image download failed (${response.status})`)
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new Error('heard: image exceeds the download limit')
  }
  let bytes = await readBodyLimited(response, maxBytes)
  if (attachment.file) {
    const buffer = Uint8Array.from(bytes).buffer
    bytes = Buffer.from(await decryptAttachment(buffer, attachment.file))
  }
  const mimetype = sniffMime(bytes)
  if (!mimetype) throw new Error('heard: attachment is not a supported image')
  const measured = measureImage(bytes, mimetype)
  if (measured && measured.w * measured.h > 24_000_000)
    throw new Error('heard: image exceeds the 24 megapixel viewing limit')
  return {
    bytes,
    mimetype,
    imageCount: images.length,
    ...(measured ? { width: measured.w, height: measured.h } : {}),
  }
}

async function mediaUploadLimit(client: MediaClient): Promise<number> {
  const cached = uploadLimits.get(client)
  if (cached) return cached
  let limit = FALLBACK_UPLOAD_LIMIT
  for (const path of ['/_matrix/client/v1/media/config', '/_matrix/media/v3/config']) {
    try {
      const res = (await client.doRequest('GET', path)) as { 'm.upload.size'?: number } | null
      if (typeof res?.['m.upload.size'] === 'number' && res['m.upload.size'] > 0) {
        limit = res['m.upload.size']
        break
      }
    } catch {
      // Try the other media config route, then the fallback.
    }
  }
  uploadLimits.set(client, limit)
  return limit
}

async function roomEncryptsMedia(client: MediaClient, roomId: string): Promise<boolean> {
  try {
    const state = (await client.getRoomStateEvent(roomId, 'm.room.encryption', '')) as {
      algorithm?: unknown
    } | null
    return typeof state?.algorithm === 'string' && state.algorithm.length > 0
  } catch (error) {
    // No encryption state event: the room is public, same as the web composer.
    if (statusOf(error) === 404) return false
    if (client.crypto?.isRoomEncrypted) {
      try {
        return await client.crypto.isRoomEncrypted(roomId)
      } catch {
        // Fall through to a hard error. Guessing "public" would upload plaintext.
      }
    }
    throw new Error('heard: cannot tell if this room encrypts media')
  }
}

function statusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined
  const status = (error as { statusCode?: unknown }).statusCode
  return typeof status === 'number' ? status : undefined
}

function positive(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

const IMAGE_FETCH_TIMEOUT_MS = 20_000

async function downloadHttpImage(
  url: string,
  fetchImpl: typeof fetch,
  maxBytes: number,
): Promise<{ bytes: Buffer; hinted?: string }> {
  let res: Response
  try {
    res = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      headers: {
        accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8',
        'user-agent': 'heard-agent-sdk',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network'
    throw new Error(`heard: image download failed (${message})`)
  }
  if (!res.ok) throw new Error(`heard: image download failed (${res.status})`)
  // A real fetch sets the final URL. An empty url is a body we already asked for.
  if (res.url && !httpImageUrl(res.url)) throw new Error('heard: image url must be http or https')
  const hinted = mimeFromHeader(res.headers.get('content-type'))
  const declared = Number(res.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new UploadTooLargeError(declared, maxBytes)
  }
  const bytes = await readBodyLimited(res, maxBytes)
  return { bytes, ...(hinted ? { hinted } : {}) }
}

function mimeFromHeader(header: string | null): string | undefined {
  const mime = header?.split(';')[0]?.trim().toLowerCase()
  return mime || undefined
}

async function readBodyLimited(res: Response, maxBytes: number): Promise<Buffer> {
  const body = res.body
  if (!body) {
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length > maxBytes) throw new UploadTooLargeError(bytes.length, maxBytes)
    return bytes
  }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new UploadTooLargeError(total, maxBytes)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

function decodeBase64Image(input: string): { bytes: Buffer; mimetype?: string } {
  const trimmed = input.trim()
  const dataUrl = /^data:([^;,]+);base64,([\s\S]+)$/i.exec(trimmed)
  const b64 = (dataUrl?.[2] ?? trimmed).replace(/\s/g, '')
  if (!b64 || !/^[A-Za-z0-9+/]+=*$/.test(b64)) throw new Error('heard: image base64 is not valid')
  const bytes = Buffer.from(b64, 'base64')
  const hinted = dataUrl?.[1]?.toLowerCase()
  return { bytes, ...(hinted ? { mimetype: hinted } : {}) }
}

function sniffMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return 'image/gif'
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12)
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  return null
}

function measureImage(bytes: Uint8Array, mimetype: string): { w: number; h: number } | null {
  if (mimetype === 'image/png' && bytes.length >= 24) {
    return { w: u32be(bytes, 16), h: u32be(bytes, 20) }
  }
  if (mimetype === 'image/gif' && bytes.length >= 10) {
    return { w: u16le(bytes, 6), h: u16le(bytes, 8) }
  }
  if (mimetype === 'image/jpeg') return jpegSize(bytes)
  return null
}

function jpegSize(bytes: Uint8Array): { w: number; h: number } | null {
  let i = 2
  while (i + 8 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1
      continue
    }
    const marker = bytes[i + 1] ?? 0
    if (marker === 0xd8 || marker === 0xd9) {
      i += 2
      continue
    }
    const length = u16be(bytes, i + 2)
    if (length < 2) return null
    // SOF0, SOF1, SOF2 — start of frame carries the pixel size.
    if (marker >= 0xc0 && marker <= 0xc2 && i + 9 < bytes.length) {
      return { h: u16be(bytes, i + 5), w: u16be(bytes, i + 7) }
    }
    i += 2 + length
  }
  return null
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)
}

function u16le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) * 0x1000000 +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  )
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end))
}
