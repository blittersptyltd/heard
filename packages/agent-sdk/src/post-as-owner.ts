import { getHerdPost } from './owner-api.js'
import {
  compared,
  unverified,
  verifyAfterSend,
  type PostVerification,
} from './post-verification.js'
import {
  httpImageUrl,
  prepareImageSource,
  postWarningSchema,
  type PostWarnings,
  type ImageSource,
} from './media.js'
import { fitImageForWire, WIRE_IMAGE_MAX_BYTES } from './wire-image.js'

export interface PostAsMeImage extends ImageSource {
  /** Already-uploaded mxc. Not downloaded. `url` may be this or an http(s) image. */
  mxc?: string
}

export interface PostAsMeInput extends PostWarnings {
  /** heard web app, default https://heardme.app. Not the homeserver. */
  appUrl: string
  /** Agent access token from Settings → Agents. */
  agentToken: string
  herdId?: string
  text: string
  images?: PostAsMeImage[]
  audience?: 'connections' | 'everyone'
  /** Defaults to true. Retains internal assistant metadata, not a visible label. */
  viaAgent?: boolean
  fetch?: typeof fetch
}

export interface PostAsMeResult {
  published: true
  verification: PostVerification
  eventId: string
  roomId: string
  author: string
  via?: { agentUserId: string; displayName?: string }
}

interface WireImage {
  base64?: string
  mxc?: string
  mimetype?: string
  width?: number
  height?: number
}

/**
 * Publishes to the owner's profile feed as the owner.
 * The owner must have turned on "Post on my profile as me" for this agent.
 */
export async function postAsMe(input: PostAsMeInput): Promise<PostAsMeResult> {
  const audience = input.audience ?? 'connections'
  if (audience !== 'connections' && audience !== 'everyone') {
    throw new Error('heard: audience must be connections or everyone')
  }
  const warnings = postWarningSchema.parse(input)
  const images = input.images ?? []
  if (images.length > 6) throw new Error('heard: a post can have at most 6 images')
  const text = input.text.trim()
  if (!text && images.length === 0) throw new Error('heard: a post needs text or an image')
  const fetchImpl = input.fetch ?? fetch
  const wire = await toWireImages(images, fetchImpl)
  const base = input.appUrl.replace(/\/+$/, '')
  const res = await fetchImpl(`${base}/api/agents/me/post-as-owner`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.agentToken}`,
      'content-type': 'application/json',
      'x-heard-verify-post': '1',
    },
    body: JSON.stringify({
      ...warnings,
      text,
      ...(input.herdId ? { herdId: input.herdId } : {}),
      images: wire,
      audience,
      viaAgent: input.viaAgent !== false,
    }),
  })
  const json = (await res.json().catch(() => ({}))) as PostAsMeResult & {
    error?: string
    imageUrls?: unknown
    profileCheck?: unknown
  }
  if (!res.ok) throw new Error(failureMessage(json.error, res.status))
  if (typeof json.eventId !== 'string' || typeof json.roomId !== 'string') {
    throw new Error('heard: post as owner returned an unexpected response')
  }
  const verification = await verifyAfterSend(async () => {
    if (!input.herdId) {
      // Only the server holds the owner's profile credentials. It checks this
      // exact write without granting the agent the ability to browse the profile.
      if (!json.roomId || !json.eventId || typeof json.author !== 'string' || !json.author)
        return unverified('unexpected_receipt')
      if (json.profileCheck === 'verified') return compared([])
      if (json.profileCheck === 'mismatch') return compared(['profileContent'])
      return unverified(json.profileCheck === 'unverified' ? 'read_failed' : 'unsupported_server')
    }
    if (json.roomId !== input.herdId || !json.eventId || !json.author)
      return unverified('unexpected_receipt')
    const saved = await getHerdPost(input, input.herdId, json.eventId, AbortSignal.timeout(8000))
    const fields: string[] = []
    if (saved.author !== json.author) fields.push('author')
    if (saved.text !== text) fields.push('text')
    if ((saved.contentWarning ?? '') !== (warnings.contentWarning ?? ''))
      fields.push('contentWarning')
    if (saved.sensitive !== (warnings.sensitive === true)) fields.push('sensitive')
    const urls = json.imageUrls
    const expected = wire.map(
      (image, index) => image.mxc ?? (Array.isArray(urls) ? urls[index] : undefined),
    )
    if (
      saved.images.length !== expected.length ||
      expected.some((url, i) => typeof url === 'string' && saved.images[i]?.url !== url)
    )
      fields.push('images')
    if (!fields.length && expected.some((url) => typeof url !== 'string'))
      return unverified('missing_image_receipt')
    return compared(fields)
  })
  return {
    published: true,
    verification,
    eventId: json.eventId,
    roomId: json.roomId,
    author: json.author,
    ...(json.via ? { via: json.via } : {}),
  }
}

// Retain original files when the complete carousel fits the hosted request.
// Refit from the prepared bytes in order, without reopening paths or URLs.
export async function toWireImages(images: PostAsMeImage[], fetchImpl: typeof fetch) {
  const wire: WireImage[] = []
  for (const image of images) wire.push(await toWireImage(image, fetchImpl))
  if (wire.reduce((size, image) => size + (image.base64?.length ?? 0), 0) > 4_000_000) {
    const count = wire.filter((image) => image.base64).length
    for (const [index, image] of wire.entries()) {
      if (image.base64) wire[index] = await toWireImage(image, fetchImpl, count)
    }
  }
  return wire
}

export async function toWireImage(
  image: PostAsMeImage,
  fetchImpl: typeof fetch,
  imageCount = 1,
): Promise<WireImage> {
  const mxc = image.mxc?.trim() || (image.url?.trim().startsWith('mxc://') ? image.url.trim() : '')
  const locals = [image.data, image.path, image.base64].filter((v) => v != null && v !== '')
  const http = httpImageUrl(image.url)
  if (mxc && (locals.length > 0 || http)) {
    throw new Error('heard: image needs a file or an mxc, not both')
  }
  if (image.url?.trim() && !mxc && !http && locals.length === 0) {
    throw new Error('heard: image url must be http or https')
  }
  if (mxc) {
    return {
      mxc,
      ...(image.mimetype ? { mimetype: image.mimetype } : {}),
      ...(image.width ? { width: image.width } : {}),
      ...(image.height ? { height: image.height } : {}),
    }
  }
  const prepared = await prepareImageSource(image, { fetch: fetchImpl })
  // Leave space for base64, JSON and the article in one hosted request.
  const fitted = fitImageForWire(prepared, {
    maxBytes: Math.min(WIRE_IMAGE_MAX_BYTES, Math.floor(3_000_000 / imageCount)),
  })
  return {
    base64: fitted.bytes.toString('base64'),
    mimetype: fitted.mimetype,
    ...(fitted.width ? { width: fitted.width } : {}),
    ...(fitted.height ? { height: fitted.height } : {}),
  }
}

function failureMessage(error: string | undefined, status: number): string {
  switch (error) {
    case 'encrypted_herd':
      return 'heard: encrypted herds are not supported for posting as the owner'
    case 'herd_rules':
      return 'heard: this herd does not allow this AI-assisted post'
    case 'rules_not_accepted':
      return 'heard: the owner must accept the current herd rules first'
    case 'herd_unavailable':
      return 'heard: the owner is not a member of an available herd'

    case 'grant_off':
      return 'heard: this agent cannot post as the owner. Turn it on in Settings → Agents.'
    case 'revoked':
      return 'heard: this agent has been revoked.'
    case 'publish_unavailable':
      return 'heard: the publish sign-in is no longer valid. The owner needs to turn posting on again.'
    case 'no_profile_room':
      return 'heard: that profile does not exist yet.'
    case 'not_agent':
      return 'heard: this token is not a heard agent.'
    case 'unauthorised':
      return 'heard: the agent token was rejected.'
    case 'invalid_input':
      return 'heard: that post was rejected.'
    case 'cannot_post':
      return 'heard: the owner could not post in that room.'
    default:
      return `heard: post as owner failed (${error ?? status})`
  }
}
