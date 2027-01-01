import 'server-only'
import { declaredAccountType } from '@/lib/account-type'
import { z } from 'zod'
import { personName } from '../fediverse-handle'
import { discoverActor, isProfileName } from './activitypub/actors'
import { domain } from './activitypub/protocol'
import { pilot } from './activitypub/store'
import { exchange } from './activitypub/transport'
import { localDirectory } from './public-profile'
import { createAdminClient } from './supabase-admin'

const person = z.object({
  accountType: declaredAccountType.optional().catch(undefined),
  username: z.string().refine(isProfileName),
  name: z.string().trim().min(1).max(100),
})
const directory = z.object({
  version: z.literal(1),
  people: z.array(person).max(12),
  partial: z.boolean(),
})
function matches(term: string, row: z.infer<typeof person>) {
  const text = (row.username + ' ' + row.name).normalize('NFC').toLowerCase()
  return term
    .toLowerCase()
    .split(/\s+/)
    .every((part) => text.includes(part))
}

// Never return raw Matrix results or recursively query peers from this endpoint.
export async function publicPeople(term: string) {
  const candidates = await localDirectory(term)
  const people: z.infer<typeof person>[] = []
  let partial = false
  const suffix = ':' + domain
  for (let i = 0; i < candidates.length && i < 12; i += 4) {
    const batch = await Promise.allSettled(
      candidates.slice(i, i + 4).map(async ({ user_id, display_name }) => {
        if (!user_id.startsWith('@') || !user_id.endsWith(suffix)) return
        const username = user_id.slice(1, -suffix.length)
        if (!isProfileName(username)) return
        const found = await discoverActor(username)
        if (!found || found.actor.kind === 'Group' || found.profile.userId !== user_id) return
        const existing = await pilot(username)
        if (existing && (!existing.enabled || existing.room_id !== found.actor.room_id)) return
        const name = (display_name?.trim() || found.profile.displayName || username).slice(0, 100)
        const row = {
          ...(found.profile.accountType && { accountType: found.profile.accountType }),
          username,
          name: name === user_id ? username : name,
        }
        if (matches(term, row)) return row
      }),
    )
    for (const item of batch) {
      if (item.status === 'rejected') partial = true
      else if (item.value) people.push(item.value)
    }
  }
  return { version: 1, people, partial }
}

// Peers can supply a display name and local username only. Bind all URLs to
// the configured origin. Follow independently re-resolves WebFinger and actor.
export async function peerPeople(reader: string, query: string, peers: string[]) {
  const term = personName(query)
  if (!term) throw Error('Invalid name')
  const results = await Promise.allSettled(
    peers.map(async (host) => {
      const origin = 'https://' + host
      const url = origin + '/api/heard/people?' + new URLSearchParams({ q: term })
      const data = directory.parse(JSON.parse((await exchange(url, null)).toString()))
      const accounts = data.people
        .filter((p) => matches(term, p))
        .map(({ username, name, accountType }) => ({
          ...(accountType && { accountType }),
          actor: origin + '/ap/' + username,
          handle: username + '@' + host,
          profile: origin + '/u/' + username,
          name,
        }))
      return { accounts, partial: data.partial }
    }),
  )
  const partial = results.some((r) => r.status === 'rejected' || r.value.partial)
  const rows = results.flatMap((r) => (r.status === 'fulfilled' ? r.value.accounts : []))
  const accounts = Array.from(new Map(rows.map((row) => [row.actor, row])).values())
  if (!accounts.length) return { accounts: [], partial }
  const { data } = await createAdminClient()
    .from('activitypub_subscriptions')
    .select('id,handle,state,actor')
    .eq('reader', reader)
    .in('state', ['accepted', 'requested', 'pending'])
    .in(
      'actor',
      accounts.map((a) => a.actor),
    )
    .throwOnError()
  return {
    accounts: accounts.map((a) => ({
      ...a,
      subscription: data?.find((s) => s.actor === a.actor) ?? null,
    })),
    partial,
  }
}
