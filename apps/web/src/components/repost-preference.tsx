'use client'
import { ProfileFilter, useFilterAsOption } from './filter-as'

import { repostsEnabled, setRepostsEnabled, type HeardClient } from '@heard/core'
import { useState } from 'react'
import { PageOptionsMenu } from './page-options-menu'
import { ProfileFrequency, useFrequencyOption } from './profile-frequency'
import { AccountBadge } from './account-badge'
import { useLocalAccountTypes } from '@/lib/client/account-types'
import type { AccountType } from '@/lib/account-type'
import { PostIcon } from './post-icon'

function useRepostPreference(heard: HeardClient, source: string) {
  const [saving, setSaving] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  async function save(show: boolean) {
    setSaving(show)
    setFailed(false)
    try {
      await setRepostsEnabled(heard.matrix, source, show)
    } catch {
      setFailed(true)
    } finally {
      setSaving(null)
    }
  }
  return { saving, failed, save, enabled: saving ?? repostsEnabled(heard.matrix, source) }
}

// Always target the account that shared the post, independently of its original author.
export function RepostCredit({
  heard,
  source,
  handle,
  name,
  actor = source,
  accountKind,
  blocked,
}: {
  heard: HeardClient
  source: string
  handle: string
  name?: string
  actor?: string
  accountKind?: AccountType
  blocked?: string
}) {
  const kinds = useLocalAccountTypes(heard)
  const filters = useFilterAsOption({ heard, actor, label: handle }, blocked)
  const feed = useFrequencyOption({ heard, source, label: handle }, blocked)
  const { saving, failed, save, enabled } = useRepostPreference(heard, source)
  return (
    <div className="relative z-10 w-full min-w-0 text-xs font-normal">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="flex min-w-0 items-center gap-1.5 opacity-70" title={handle}>
          <PostIcon name="repost" />
          <span className="min-w-0 truncate">{name || handle}</span>
          <AccountBadge
            heard={heard}
            compact
            author={actor}
            kind={accountKind ?? kinds.get(actor)}
          />
          <span className="shrink-0">reposted</span>
        </span>
        <PageOptionsMenu
          label={'Repost options for ' + handle}
          triggerClassName="page-options-trigger -my-1 -mr-2 ml-auto rounded-full opacity-70 hover:bg-gray-500/15 hover:opacity-100 aria-expanded:bg-gray-500/15 [&_svg]:size-5"
          disabled={saving !== null}
          options={[
            {
              id: 'reposts',
              label: (enabled ? 'Turn off' : 'Turn on') + ' reposts from ' + handle,
              description: blocked,
              disabled: !!blocked,
              onSelect: () => void save(!enabled),
            },
            feed.option,
            filters.option,
          ]}
        />
        {feed.dialog}
        {filters.dialog}
      </div>
      {saving !== null && <span role="status">Saving…</span>}
      {failed && <p role="alert">Could not save this preference. Try again.</p>}
    </div>
  )
}

export function RepostPreference({
  heard,
  source,
  actor = source,
  label,
}: {
  actor?: string
  heard: HeardClient
  source: string
  label: string
}) {
  const { saving, failed, save, enabled } = useRepostPreference(heard, source)
  return (
    <div className="flex w-full flex-wrap items-center gap-x-5 pl-12 text-sm">
      <ProfileFrequency heard={heard} source={source} label={label} />
      <ProfileFilter heard={heard} actor={actor} label={label} />
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 px-1">
        <input
          type="checkbox"
          className="size-4"
          checked={enabled}
          disabled={saving !== null}
          onChange={(event) => void save(event.target.checked)}
        />
        <span>
          Show reposts<span className="sr-only"> from {label}</span>
        </span>
      </label>
      {saving !== null && (
        <span className="ml-2 text-xs" role="status">
          Saving…
        </span>
      )}
      {failed && <p role="alert">Could not save this preference. Try again.</p>}
    </div>
  )
}
