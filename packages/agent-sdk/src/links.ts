import { z } from 'zod'

/** Matrix content key heard clients use for a message/comment link preview (posts use `preview`). */
export const LINK_PREVIEW_KEY = 'au.heard.link_preview'

/**
 * What an agent sees about a shared link without another call: the sender-fetched card when
 * one was attached, otherwise just the first explicit link. All of it is audience content.
 */
export interface SharedLink {
  url: string
  title?: string
  description?: string
  /** True when the sender attached a thumbnail image to the card. */
  hasImage?: boolean
  /** `preview`: card metadata the sender attached; `text`: a link found in the text only. */
  source: 'preview' | 'text'
}

const URL_SCHEMA = z
  .string()
  .max(2048)
  .url()
  .refine((value) => {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  })
const PREVIEW = z.object({
  url: URL_SCHEMA,
  title: z.string().max(300),
  description: z.string().max(600),
  image: z.unknown().optional(),
})
// Same boundaries as the heard web client: stop at whitespace, quotes, brackets and emoji.
// Variation selectors, keycaps and joiners are listed singly on purpose: they end a link.
const CANDIDATE =
  // eslint-disable-next-line no-misleading-character-class
  /https?:\/\/[^\s<>"'`\u200b-\u200d\u2060\ufe0e\ufe0f\u20e3\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\p{Extended_Pictographic}\p{Regional_Indicator}]+/iu
const TRAILING = /[.,!?;:…*_~]$/u
const PAIRS: Record<string, string> = { ')': '(', ']': '[', '}': '{' }

export function firstLinkInText(body: string): string | undefined {
  let rest = body
  for (;;) {
    const match = rest.match(CANDIDATE)
    if (!match) return undefined
    let link = match[0]
    for (;;) {
      const last = link.at(-1) ?? ''
      const open = PAIRS[last]
      if (TRAILING.test(last)) link = link.slice(0, -1)
      else if (open && link.split(open).length < link.split(last).length) link = link.slice(0, -1)
      else break
    }
    if (URL_SCHEMA.safeParse(link).success) return link
    rest = rest.slice((match.index ?? 0) + match[0].length)
  }
}

/** The link an event shares, from its attached preview or its text. */
export function sharedLinkOf(content: Record<string, unknown>): SharedLink | undefined {
  const body = typeof content['body'] === 'string' ? content['body'] : ''
  const preview = PREVIEW.safeParse(content[LINK_PREVIEW_KEY] ?? content['preview'])
  if (preview.success)
    return {
      url: preview.data.url,
      title: preview.data.title,
      ...(preview.data.description ? { description: preview.data.description } : {}),
      ...(preview.data.image ? { hasImage: true } : {}),
      source: 'preview',
    }
  const url = firstLinkInText(body)
  return url ? { url, source: 'text' } : undefined
}

export const readLinkResultSchema = z.object({
  requestedUrl: z.string(),
  url: z.string(),
  title: z.string(),
  description: z.string(),
  siteName: z.string().optional(),
  imageUrl: z.string().optional(),
  lang: z.string().optional(),
  publishedAt: z.string().optional(),
  text: z.string(),
  truncated: z.boolean(),
  totalCharacters: z.number().int().nonnegative(),
  /** False for a file link (PDF, image, document…): only its name, type and size are known. */
  readable: z.boolean().optional(),
  file: z
    .object({
      name: z.string(),
      type: z.string(),
      size: z.number().int().nonnegative().optional(),
    })
    .optional(),
  note: z.string().optional(),
  untrusted: z.string(),
})
export type ReadLinkResult = z.infer<typeof readLinkResultSchema>
