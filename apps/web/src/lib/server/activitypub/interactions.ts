import 'server-only'
import { load } from 'cheerio'
import { z } from 'zod'
import { createAdminClient } from '../supabase-admin'
import { actor, context, objectId } from './protocol'
import { publicPhoto } from './source'
import { scopeOf } from './actors'
import type { Pilot } from './store'
import { InvalidActivity, remoteUrl } from './transport'

const activity = z.object({
  actor: z.string(),
  id: z.string(),
  type: z.string(),
  object: z.unknown(),
})
const reference = z.union([z.string(), z.object({ id: z.string() }).transform((o) => o.id)])
const addresses = z.union([z.string(), z.array(z.string())]).optional()
const note = z.object({
  type: z.literal('Note'),
  id: z.string(),
  attributedTo: z.string(),
  inReplyTo: reference,
  to: addresses,
  cc: addresses,
  content: z.string().max(50000),
  summary: z.string().nullish(),
  sensitive: z.boolean().optional(),
  published: z.iso.datetime({ offset: true }),
  updated: z.iso.datetime({ offset: true }).optional(),
})
function sameOrigin(id: string, origin: string) {
  const url = new URL(id)
  if (url.origin !== origin || url.username || url.password || id.length > 1600 || url.href !== id)
    throw new InvalidActivity('Wrong interaction origin')
  return id
}
function target(id: string, local: string) {
  const prefix = local + '/posts/'
  if (!id.startsWith(prefix)) return null
  const event = decodeURIComponent(id.slice(prefix.length))
  return /^\$[\w-]{1,255}$/.test(event) && objectId(event, local) === id ? event : null
}
function plain(html: string) {
  const $ = load(html, {}, false)
  $('script,style,template').remove()
  $('br').replaceWith('\n')
  $('p').append('\n\n')
  return $.root().text().trim().slice(0, 10000)
}
export function interaction(value: unknown, local = actor) {
  const parsed = activity.safeParse(value)
  if (!parsed.success) throw new InvalidActivity('Invalid activity')
  const a = parsed.data
  const origin = remoteUrl(a.actor).origin
  sameOrigin(a.id, origin)
  const base = {
    p_actor: a.actor,
    p_body: null as string | null,
    p_warning: null as string | null,
    p_changed: '1970-01-01T00:00:00.000Z',
    p_withdrawn: false,
    p_event: null as string | null,
  }
  if (a.type === 'Like' || a.type === 'Announce') {
    if (a.type === 'Announce') {
      const { to, cc } = z.object({ to: addresses, cc: addresses }).parse(value)
      if (![to, cc].flat().includes(context + '#Public')) return null
    }
    const event = target(reference.parse(a.object), local)
    return event
      ? { ...base, p_kind: a.type === 'Like' ? 'like' : 'repost', p_object: a.id, p_event: event }
      : null
  }
  if (a.type === 'Undo') {
    const original = z
      .object({ type: z.enum(['Like', 'Announce']), id: z.string(), actor: z.literal(a.actor) })
      .parse(a.object)
    return {
      ...base,
      p_kind: original.type === 'Like' ? 'like' : 'repost',
      p_object: sameOrigin(original.id, origin),
      p_withdrawn: true,
    }
  }
  if (a.type === 'Delete') {
    return {
      ...base,
      p_kind: 'reply',
      p_object: sameOrigin(reference.parse(a.object), origin),
      p_withdrawn: true,
    }
  }
  if (a.type !== 'Create' && a.type !== 'Update') return null
  const obj = note.safeParse(a.object)
  if (!obj.success) return null
  const n = obj.data
  if (n.attributedTo !== a.actor) throw new InvalidActivity('Wrong reply author')
  const id = sameOrigin(n.id, origin)
  if (!id.startsWith(a.actor + '/') || new URL(id).hash)
    throw new InvalidActivity('Invalid Note ID')
  const event = target(n.inReplyTo, local)
  if (!event) return null
  const pub = context + '#Public'
  const isPublic = [n.to, n.cc].flat().includes(pub)
  const body = isPublic ? plain(n.content) : ''
  if (!body && a.type === 'Create') return null
  return {
    ...base,
    p_kind: 'reply',
    p_object: id,
    p_event: event,
    p_changed: n.updated ?? n.published,
    p_body: body || null,
    p_warning: body
      ? n.summary
        ? plain(n.summary).slice(0, 500)
        : n.sensitive
          ? 'Sensitive content'
          : null
      : null,
  }
}
export async function saveInteraction(
  change: NonNullable<ReturnType<typeof interaction>>,
  p: Pilot,
) {
  if (
    change.p_event &&
    (!p.enabled ||
      !(await publicPhoto(
        p.room_id,
        change.p_event,
        scopeOf(p) ? 0 : Date.parse(p.enabled_at),
        scopeOf(p),
      )))
  )
    return
  if (p.username && change.p_event)
    await createAdminClient()
      .from('activitypub_event_actors')
      .upsert(
        { event_id: change.p_event, local_actor: p.username },
        { onConflict: 'event_id', ignoreDuplicates: true },
      )
      .throwOnError()
  const { error } = await createAdminClient().rpc('activitypub_interact', change)
  if (error) throw error
}
