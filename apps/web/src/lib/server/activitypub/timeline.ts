import 'server-only'
import { disclosureSchema } from '@/lib/post-metadata'
import { plainText } from './plain-text'
import { z } from 'zod'
import { context } from './protocol'
import { remoteUrl } from './transport'

export const address = z.union([z.string(), z.array(z.string())]).optional()
export const publicAudience = (v: { to?: string | string[]; cc?: string | string[] }) =>
  [v.to, v.cc].flat().includes(context + '#Public')
export const note = z.object({
  'https://heardme.app/ns/disclosure': disclosureSchema.optional().catch(undefined),
  id: z.string().max(2048),
  type: z.literal('Note'),
  attachment: z.array(z.unknown()).optional(),
  attributedTo: z.string(),
  inReplyTo: z.unknown().optional(),
  url: z.string().optional(),
  content: z.string().max(50000),
  to: address,
  cc: address,
  sensitive: z.boolean().optional(),
  summary: z.string().nullish(),
  published: z.iso.datetime({ offset: true }),
  updated: z.iso.datetime({ offset: true }).optional(),
})
export const sameHost = (id: string, base: string) =>
  remoteUrl(id).origin === remoteUrl(base).origin
export const publicText = (html: string) => plainText(html, 5000, true)

export function timelineContent(post: z.infer<typeof note>) {
  const publicPost = publicAudience(post)
  const href = post.url && sameHost(post.url.split('#')[0]!, post.id) ? post.url : post.id
  const body =
    post.sensitive || post.summary ? post.summary || 'Sensitive content' : publicText(post.content)
  const photos =
    publicPost && !post.sensitive && !post.summary
      ? (post.attachment ?? []).slice(0, 4).flatMap((item) => {
          const image = z
            .object({
              type: z.enum(['Image', 'Document']),
              mediaType: z.enum([
                'image/jpeg',
                'image/webp',
                'image/png',
                'image/gif',
                'image/avif',
              ]),
              url: z.string().url().max(2048),
              name: z.string().max(2000).nullish(),
            })
            .safeParse(item)
          if (!image.success || !image.data.url.startsWith('https://')) return []
          return [{ url: image.data.url, alt: image.data.name ?? '' }]
        })
      : []

  return { href, body, photos }
}
