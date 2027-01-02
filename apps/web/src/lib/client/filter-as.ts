import type { HeardClient } from '@heard/core'

export type FilterAs = 'ai' | 'default' | 'automated' | 'organisation'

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
    data.getAccountData?.(key(actor)) ??
    data.getAccountData?.(`au.heard.filter_as.${encodeURIComponent(actor)}`)
  const kind = event?.getContent()?.kind
  return kind === 'ai' || kind === 'automated' || kind === 'organisation' ? kind : 'default'
}

export async function saveFilterAs(heard: HeardClient, actor: string, kind: FilterAs) {
  if (!actor || actor === heard.userId) throw new Error('Choose another account.')
  const data = heard.matrix as unknown as Preferences
  // An explicit reset takes precedence over a legacy override after a fresh sync.
  await data.setAccountData(key(actor), { kind })
}

export async function requestLabelReview(
  heard: HeardClient,
  actor: string,
  kind: 'ai' | 'automated' | 'incorrect',
  note: string,
) {
  const res = await fetch('/api/account-labels', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
    },
    body: JSON.stringify({ actor, kind, note }),
  })
  if (!res.ok) throw Error('Could not send the review request. Try again.')
}

const BLOCKS = 'au.heard.feed_blocks'
type Blocks = {
  getAccountData(key: typeof BLOCKS): { getContent(): { actors?: unknown } } | undefined
  setAccountData(key: typeof BLOCKS, value: { actors: string[] }): Promise<unknown>
}
export function feedBlocks(heard: HeardClient) {
  const actors = (heard.matrix as unknown as Blocks).getAccountData?.(BLOCKS)?.getContent()?.actors
  return new Set<string>(
    Array.isArray(actors)
      ? actors.filter((a) => typeof a === 'string' && a.startsWith('https://'))
      : [],
  )
}
export async function blockFromFeeds(heard: HeardClient, actor: string, block: boolean) {
  if (!actor.startsWith('https://')) throw Error('Choose a Fediverse account.')
  const actors = feedBlocks(heard)
  if (block) actors.add(actor)
  else actors.delete(actor)
  await (heard.matrix as unknown as Blocks).setAccountData(BLOCKS, { actors: [...actors] })
}
