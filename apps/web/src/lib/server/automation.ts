import 'server-only'
import { createAdminClient } from './supabase-admin'
import { domain } from './activitypub/protocol'
import {
  display,
  type Origin,
  initialPolicy,
  policyInput,
  refusal,
  type Publication,
  type Ruling,
} from '../automation'

export async function serverPolicy() {
  const { data } = await createAdminClient()
    .from('heard_automation')
    .select('settings')
    .maybeSingle()
    .throwOnError()
  return data ? policyInput.parse(data.settings) : initialPolicy(domain)
}
export async function suspended(actor: string) {
  const { data } = await createAdminClient()
    .from('reports')
    .select('outcome')
    .eq('reported_user_id', actor)
    .in('outcome', ['suspend', 'reinstate'])
    .order('resolved_at', { ascending: false })
    .limit(1)
    .maybeSingle()
    .throwOnError()
  return data?.outcome === 'suspend'
}
export async function checkPublication(input: Publication) {
  const [settings, stopped] = await Promise.all([serverPolicy(), suspended(input.actor)])
  return refusal(settings, input, stopped)
}
// Only adjudicated reports affect delivery. Never send the reporter or evidence to clients.
export async function rulings(ids: string[]) {
  const result = new Map<string, Ruling>()
  if (!ids.length) return result
  const db = createAdminClient()
  // Bound PostgREST URL size, including percent-encoded ActivityPub ids.
  for (let i = 0; i < ids.length; i += 35) {
    const { data } = await db
      .from('reports')
      .select('event_id,reported_user_id,outcome,media,resolution')
      .in('event_id', ids.slice(i, i + 35))
      .in('outcome', ['restrict', 'aiText', 'aiMedia', 'automated', 'restore'])
      .order('resolved_at', { ascending: false })
      .throwOnError()
    for (const row of data) if (!result.has(row.event_id)) result.set(row.event_id, row as Ruling)
  }
  return result
}

type Item = { eventId: string; originalId?: string; disclosure?: Origin }
export async function visiblePosts<T extends Item>(posts: T[]) {
  if (!posts.length) return posts
  const [policy, decisions] = await Promise.all([
    serverPolicy(),
    rulings(posts.map((p) => p.originalId ?? p.eventId)),
  ])
  return posts.flatMap((post) => {
    const ruling = decisions.get(post.originalId ?? post.eventId)
    const result = display(policy, post.disclosure ?? {}, ruling)
    return result.visible ? [ruling ? { ...post, disclosure: result.origin } : post] : []
  })
}
export async function visibleRemote<
  T extends { object_id: string; author: string; disclosure?: Origin },
>(posts: T[]) {
  if (!posts.length) return posts
  const [policy, decisions, { data: stops }] = await Promise.all([
    serverPolicy(),
    rulings(posts.map((p) => p.object_id)),
    createAdminClient()
      .from('reports')
      .select('reported_user_id,outcome')
      .in('outcome', ['suspend', 'reinstate'])
      .like('reported_user_id', 'https://%')
      .order('resolved_at', { ascending: true })
      .throwOnError(),
  ])
  const suspendedIds = new Set<string>()
  for (const row of stops) {
    if (row.outcome === 'suspend') suspendedIds.add(row.reported_user_id)
    else suspendedIds.delete(row.reported_user_id)
  }
  return posts.flatMap((post) => {
    const ruling = decisions.get(post.object_id)
    const result = display(policy, post.disclosure ?? {}, ruling)
    return !suspendedIds.has(post.author) && result.visible
      ? [{ ...post, disclosure: result.origin }]
      : []
  })
}
