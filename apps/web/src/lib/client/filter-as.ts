import type { HeardClient } from '@heard/core'

export type FilterAs = 'default' | 'automated' | 'organisation'

// Key on the original Matrix ID or ActivityPub actor URL. Subscription IDs change
// across follows and are different for posts shared by someone else.
type Key = `au.heard.filter_as.${string}`
type Preferences = {
  getAccountData(key: Key): { getContent(): { kind?: unknown } | undefined } | undefined
  setAccountData(key: Key, data: { kind?: Exclude<FilterAs, 'default'> }): Promise<unknown>
}

function key(actor: string): Key {
  return `au.heard.filter_as.${encodeURIComponent(actor)}`
}

export function filterAs(heard: HeardClient, actor: string): FilterAs {
  const data = heard.matrix as unknown as Preferences
  const kind = data.getAccountData(key(actor))?.getContent()?.kind
  return kind === 'automated' || kind === 'organisation' ? kind : 'default'
}

export async function saveFilterAs(heard: HeardClient, actor: string, kind: FilterAs) {
  if (!actor || actor === heard.userId) throw new Error('Choose another account.')
  const data = heard.matrix as unknown as Preferences
  await data.setAccountData(key(actor), kind === 'default' ? {} : { kind })
}
