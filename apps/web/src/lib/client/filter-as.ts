import type { HeardClient } from '@heard/core'

export type FilterAs = 'default' | 'automated' | 'organisation'

// Key on the original Matrix ID or ActivityPub actor URL. Subscription IDs change
// across follows and are different for posts shared by someone else.
type Key = `au.heard.filter_as.${string}`
type Preferences = {
  getAccountData(key: Key): { getContent(): { kind?: unknown } | undefined } | undefined
  setAccountData(key: Key, data: { kind: FilterAs }): Promise<unknown>
}

function key(actor: string): Key {
  // The SDK encodes the event type for the URL. Pre-escaped identifiers
  // would be double encoded and rejected by the auth gateway.
  const bytes = new TextEncoder().encode(actor)
  return `au.heard.filter_as.v2.${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export function filterAs(heard: HeardClient, actor: string): FilterAs {
  const data = heard.matrix as unknown as Preferences
  // Some direct Matrix installations accepted the original event type.
  const event =
    data.getAccountData(key(actor)) ??
    data.getAccountData(`au.heard.filter_as.${encodeURIComponent(actor)}`)
  const kind = event?.getContent()?.kind
  return kind === 'automated' || kind === 'organisation' ? kind : 'default'
}

export async function saveFilterAs(heard: HeardClient, actor: string, kind: FilterAs) {
  if (!actor || actor === heard.userId) throw new Error('Choose another account.')
  const data = heard.matrix as unknown as Preferences
  // An explicit reset takes precedence over a legacy override after a fresh sync.
  await data.setAccountData(key(actor), { kind })
}
