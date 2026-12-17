import { z } from 'zod'
import type { Attachment } from './attachments.js'

/**
 * Link handling shared by posts, Messages and comments. A preview is fetched once by the
 * sender (through heard's guarded preview endpoint) and travels inside the event content, so
 * in encrypted rooms it is end-to-end encrypted like the message. Readers never fetch it.
 */

/** Matrix content key for a message or comment link preview. Posts use `preview`. */
export const LINK_PREVIEW_KEY = 'au.heard.link_preview'

export const linkUrlSchema = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    // Refinements also run when the preceding URL check fails.
    try {
      const url = new URL(value)
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    } catch {
      return false
    }
  })

export const matrixImageSchema = z
  .object({
    description: z.string().max(2000).optional(),
    url: z.string().startsWith('mxc://').optional(),
    file: z
      .object({
        url: z.string().startsWith('mxc://'),
        key: z.object({
          kty: z.literal('oct'),
          key_ops: z.array(z.string()),
          alg: z.literal('A256CTR'),
          k: z.string(),
          ext: z.boolean(),
        }),
        iv: z.string(),
        hashes: z.record(z.string(), z.string()),
        v: z.string(),
      })
      .optional(),
    info: z.object({
      mimetype: z.string(),
      size: z.number().nonnegative(),
      w: z.number().positive().optional(),
      h: z.number().positive().optional(),
    }),
  })
  .refine((value) => !!(value.url || value.file))

export const linkPreviewSchema = z.object({
  url: linkUrlSchema,
  title: z.string().max(300),
  description: z.string().max(600),
  image: matrixImageSchema.optional(),
})

export interface LinkPreview {
  url: string
  title: string
  description: string
  image?: Attachment
}

// A URL ends at whitespace, angle brackets, quotes, emoji (including ZWJ, variation selectors
// and keycaps) or CJK/full-width punctuation, so "see https://a.b/c😀" links only "https://a.b/c".
// Variation selectors, keycaps and joiners are listed singly on purpose: they end a link.
const CANDIDATE =
  // eslint-disable-next-line no-misleading-character-class
  /https?:\/\/[^\s<>"'`\u200b-\u200d\u2060\ufe0e\ufe0f\u20e3\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\p{Extended_Pictographic}\p{Regional_Indicator}]+/giu
const TRAILING = /[.,!?;:…*_~]$/u
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

function count(text: string, char: string): number {
  return text.split(char).length - 1
}

/** Drop prose punctuation after a link, keeping balanced brackets such as wiki/Foo_(bar). */
function trimLink(candidate: string): string {
  let link = candidate
  for (;;) {
    const last = link.at(-1) ?? ''
    if (TRAILING.test(last)) link = link.slice(0, -1)
    else if (PAIRS[last] && count(link, PAIRS[last]) < count(link, last)) link = link.slice(0, -1)
    else return link
  }
}

export type LinkSegment = { text: string; url?: string }

/** Text split into plain runs and explicit http(s) links. Joining every `text` gives the input. */
export function linkSegments(body: string): LinkSegment[] {
  const segments: LinkSegment[] = []
  let index = 0
  for (const match of body.matchAll(CANDIDATE)) {
    const link = trimLink(match[0])
    if (!linkUrlSchema.safeParse(link).success) continue
    const start = match.index ?? 0
    if (start > index) segments.push({ text: body.slice(index, start) })
    segments.push({ text: link, url: link })
    index = start + link.length
  }
  if (index < body.length) segments.push({ text: body.slice(index) })
  return segments
}

/** The first explicit web link in the text, if any. */
export function firstLink(body: string): string | undefined {
  return linkSegments(body).find((segment) => segment.url)?.url
}

export function sameLink(a: string, b: string): boolean {
  try {
    return new URL(a).href === new URL(b).href
  } catch {
    return false
  }
}

/** True when `url` is one of the links written in `body`. */
export function bodyLinks(body: string, url: string): boolean {
  return linkSegments(body).some((segment) => segment.url && sameLink(segment.url, url))
}

/**
 * The one rule for link previews in Messages (DMs and group chats): only in an unencrypted
 * chat. Fetching a card sends the URL to heard's server, which an end-to-end encrypted chat
 * must never do, so there links stay plain text. Posts and comments keep previews. A room
 * that is not loaded yet counts as encrypted.
 */
export function chatLinkPreviews(
  room: { hasEncryptionStateEvent(): boolean } | null | undefined,
): boolean {
  return !!room && !room.hasEncryptionStateEvent()
}

/**
 * A preview for message/comment content, only when its link is still written in the text,
 * so a card can never point somewhere the message does not show.
 */
export function messageLinkPreview(
  content: Record<string, unknown>,
  body: string,
): LinkPreview | undefined {
  if (content[LINK_PREVIEW_KEY] === undefined) return undefined
  const parsed = linkPreviewSchema.safeParse(content[LINK_PREVIEW_KEY])
  if (!parsed.success || !bodyLinks(body, parsed.data.url)) return undefined
  return parsed.data as LinkPreview
}

/** Content fields for a preview, validated; private rooms require an encrypted image. */
export function linkPreviewContent(
  encrypted: boolean,
  body: string,
  preview: LinkPreview | undefined,
): Record<string, LinkPreview> {
  if (!preview) return {}
  const parsed = linkPreviewSchema.parse(preview) as LinkPreview
  if (!bodyLinks(body, parsed.url)) throw new Error('The preview link must be in the message.')
  if (encrypted && parsed.image && !parsed.image.file)
    throw new Error('Private previews must be encrypted.')
  return { [LINK_PREVIEW_KEY]: parsed }
}
