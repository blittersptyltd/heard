'use client'
import { ProfileFilter } from './filter-as'
import { AccountBadge } from './account-badge'
import { recordLiveRead } from '@/lib/client/federation-timing'
import type { HeardClient } from '@heard/core'
import type { RemotePost } from '@/lib/client/home-views'
import { watchDiscussion, onDiscussionRecovery } from '@/lib/client/discussion-live'
import { RepostPreference } from './repost-preference'
import { Avatar } from './person'
import { readableName, type Profile } from '@/lib/client/remote-profile'
import { useEffect, useState } from 'react'

const endpoint = '/api/activitypub/subscriptions'
const authorization = (heard: HeardClient) => ({
  Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
})
export type Contact = { id: string; handle: string; actor: string; state: string }
export interface RemoteAccount extends Profile {
  actor: string
  handle: string
  subscription: Contact | null
}

type Engagement = NonNullable<RemotePost['engagement']>
const noEngagement: Engagement = {
  likes: 0,
  reposts: 0,
  comments: 0,
  liked: false,
  reposted: false,
}

export function withEngagement(p: RemotePost, engagement: Engagement, live: boolean): RemotePost {
  // Apply only the change since the last local snapshot. Origin totals may
  // already include earlier Heard actions, including the current viewer's.
  const adjust = (field: 'likes' | 'reposts') => {
    const value = p.totals?.[field]
    return value === undefined
      ? undefined
      : Math.max(0, value + engagement[field] - (p.engagement?.[field] ?? 0))
  }
  return {
    ...p,
    engagement,
    discussionRevision: (p.discussionRevision ?? 0) + Number(live),
    totals: p.totals && { ...p.totals, likes: adjust('likes'), reposts: adjust('reposts') },
  }
}

// The inbox stores the Note ID for originals and the Announce ID for reposts.
// Resolve the source from this reader's accepted follow, never from the Note's text.
export function attributeReposts(posts: RemotePost[], contacts: Contact[]): RemotePost[] {
  const sources = new Map(contacts.filter((c) => c.state === 'accepted').map((c) => [c.id, c]))
  return posts.map((post) => {
    const source = sources.get(post.subscription)
    if (!source || post.activity_id === post.object_id) return post
    return { ...post, repostedBy: { actor: source.actor, handle: source.handle } }
  })
}

export function useFediverseFollowing(heard: HeardClient | null, contactsOnly = false) {
  const [result, setResult] = useState<{
    identity: HeardClient
    following: Contact[]
    posts: RemotePost[]
  }>()
  useEffect(() => {
    if (!heard) return
    const identity = heard
    const controller = new AbortController()
    const summaries = new Map<string, Pick<RemotePost, 'replyCount' | 'totals' | 'preview'>>()
    let version = 0
    let engagementVersion = 0
    let summaryVersion = 0
    const live = new Map<string, { activity: string; stop: () => void }>()
    const feeds = new Map<string, () => void>()
    let pendingFeed: ReturnType<typeof setTimeout> | undefined
    function changed() {
      if (pendingFeed || controller.signal.aborted) return
      pendingFeed = setTimeout(() => {
        pendingFeed = undefined
        refresh()
      }, 0)
    }
    function watchFeeds(contacts: Contact[]) {
      const current = new Set(contacts.map((c) => c.id))
      for (const [id, stop] of feeds)
        if (!current.has(id)) {
          stop()
          feeds.delete(id)
        }
      for (const id of current)
        if (!feeds.has(id)) feeds.set(id, watchDiscussion('feed:' + id, changed))
    }
    const requests = new Map<string, AbortController>()
    function updateObject(object: string, engagement: Engagement, signal: boolean) {
      engagementVersion++
      // A live discussion change invalidates the outside reply count. A local
      // reaction only invalidates the first pass that also writes likes and reposts.
      if (signal) summaryVersion++
      setResult((old) =>
        old?.identity === identity
          ? {
              ...old,
              posts: old.posts.map((p) =>
                p.object_id === object ? withEngagement(p, engagement, signal) : p,
              ),
            }
          : old,
      )
    }
    async function readEngagement(p: RemotePost) {
      const id = p.object_id
      requests.get(id)?.abort()
      const request = new AbortController()
      requests.set(id, request)
      try {
        const query = new URLSearchParams({
          subscription: p.subscription,
          activity: p.activity_id,
          engagement: '1',
        })
        const response = await fetch('/api/activitypub/remote?' + query, {
          headers: authorization(identity),
          signal: request.signal,
        })
        if (!response.ok) return
        const data = await response.json()
        if (!request.signal.aborted) updateObject(id, data.engagement ?? noEngagement, true)
      } catch {
        /* The next feed refresh recovers a failed read. */
      } finally {
        if (requests.get(id) === request) requests.delete(id)
      }
    }
    function watchPosts(posts: RemotePost[]) {
      const current = new Map(posts.map((p) => [p.object_id, p]))
      for (const [id, row] of live)
        if (row.activity !== current.get(id)?.activity_id) {
          row.stop()
          requests.get(id)?.abort()
          live.delete(id)
        }
      for (const [id, p] of current)
        if (!live.has(id))
          live.set(id, {
            activity: p.activity_id,
            stop: watchDiscussion(id, () => void readEngagement(p)),
          })
    }
    async function load() {
      const start = performance.now()
      const seq = ++version
      const snapshot = engagementVersion
      const res = await fetch(contactsOnly ? endpoint + '?contacts=1' : endpoint, {
        headers: authorization(identity),
        signal: controller.signal,
      })
      if (!res.ok) return
      const data = await res.json()
      if (controller.signal.aborted || seq !== version) return
      // An interaction overtook this snapshot. Re-read so a new post is not lost.
      if (snapshot !== engagementVersion) return changed()
      if (!contactsOnly) {
        watchPosts(data.posts ?? [])
        watchFeeds(data.following ?? [])
      }
      const merge = (posts: RemotePost[]) =>
        posts.map((p) => ({ ...p, ...summaries.get(p.object_id) }))
      setResult({
        ...data,
        posts: merge(attributeReposts(data.posts ?? [], data.following ?? [])),
        identity,
      })
      if (!contactsOnly) recordLiveRead('feed', start)
      if (contactsOnly || !data.posts?.length) return
      const batch = ++summaryVersion
      const current = new Set<string>(data.posts.map((p: RemotePost) => p.object_id))
      for (const id of summaries.keys()) if (!current.has(id)) summaries.delete(id)
      // Paint the origin totals first. Only request discussion checks if needed.
      for (const suffix of ['?counts=1', '?counts=1&verify=1']) {
        const resCounts = await fetch(endpoint + suffix, {
          headers: authorization(identity),
          signal: controller.signal,
        })
        if (!resCounts.ok) return
        const { counts, totals } = await resCounts.json()
        if (controller.signal.aborted || batch !== summaryVersion || !counts) return
        if (suffix === '?counts=1' && engagementVersion !== snapshot) return
        let needsCheck = false
        for (const id of current) {
          const replyCount = counts[id]
          if (!Number.isSafeInteger(replyCount)) continue
          const totalsForPost = totals?.[id]
          if (replyCount > 0 && totalsForPost && totalsForPost.visible === undefined)
            needsCheck = true
          const { preview, ...engagementTotals } = totalsForPost ?? {}
          summaries.set(id, { replyCount, totals: engagementTotals, preview })
        }
        setResult((old) => {
          if (old?.identity !== identity) return old
          if (suffix === '?counts=1') return { ...old, posts: merge(old.posts) }
          // A like or repost may have completed while the discussion was loading.
          // The second pass should only change reply counts.
          return {
            ...old,
            posts: old.posts.map((p) => {
              const summary = summaries.get(p.object_id)
              if (summary?.totals?.visible === undefined) return p
              return {
                ...p,
                replyCount: summary.replyCount,
                totals: { ...p.totals, visible: summary.totals.visible },
              }
            }),
          }
        })
        if (!needsCheck) break
      }
    }
    const refresh = () => void load().catch(() => {})
    if (contactsOnly) refresh()
    // Other servers do not forward every third-party reaction. Keep one
    // batched reconciliation of the origin feed, only while visible.
    const timer = setInterval(() => {
      if (!document.hidden) refresh()
    }, 60000)
    const recover = contactsOnly ? undefined : onDiscussionRecovery(refresh, true)
    const update = (event: Event) => {
      const { user, activity, engagement } = (event as CustomEvent).detail
      if (user !== identity.userId || contactsOnly) return
      const object = Array.from(live).find(([, row]) => row.activity === activity)?.[0]
      if (!object) return
      requests.get(object)?.abort()
      updateObject(object, engagement, false)
    }
    window.addEventListener('heard:remote-action', update)
    window.addEventListener('heard:subscriptions', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      recover?.()
      clearTimeout(pendingFeed)
      for (const stop of feeds.values()) stop()
      for (const row of live.values()) row.stop()
      for (const request of requests.values()) request.abort()
      window.removeEventListener('heard:remote-action', update)
      window.removeEventListener('heard:subscriptions', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [heard, contactsOnly])
  return result?.identity === heard ? result : undefined
}

export async function findAccount(
  heard: HeardClient,
  handle: string,
): Promise<RemoteAccount | null> {
  const res = await fetch(endpoint + '?handle=' + encodeURIComponent(handle), {
    headers: authorization(heard),
  })
  if (res.status === 404 || res.status === 400) return null
  if (!res.ok) throw Error('Account lookup failed')
  return res.json()
}

function refreshFollowing() {
  window.dispatchEvent(new Event('heard:subscriptions'))
}

export function RemotePerson({
  heard,
  account,
  inList = false,
}: {
  heard: HeardClient
  account: RemoteAccount
  inList?: boolean
}) {
  const [contact, setContact] = useState(account.subscription)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { handle, actor } = account
  const name = readableName(account.name)
  const accepted = contact?.state === 'accepted'
  const action = !contact ? 'Follow' : accepted ? 'Unfollow' : 'Cancel request'
  // An HTTP success is only receipt. Watch this Follow ID for the signed
  // response, without fetching the entire feed or polling every list row.
  useEffect(() => {
    if (!contact || accepted || inList || busy) return
    const current = contact
    const controller = new AbortController()
    let delay = 1000
    let timer = setTimeout(check, delay)
    async function check() {
      try {
        const res = await fetch(endpoint + '?id=' + encodeURIComponent(current.id), {
          headers: authorization(heard),
          signal: controller.signal,
        })
        if (res.ok) {
          const { state } = await res.json()
          if (controller.signal.aborted) return
          if (state === 'accepted' || state === 'closed' || state === 'revoked') {
            setContact(state === 'accepted' ? { ...current, state } : null)
            setError(state === 'closed' ? 'Follow request was not accepted.' : '')
            refreshFollowing()
            return
          }
        }
      } catch {
        /* A temporary outage should not cancel a pending request. */
      }
      delay = Math.min(delay * 2, 60000)
      if (!controller.signal.aborted) timer = setTimeout(check, delay)
    }
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [heard, contact, accepted, inList, busy])

  async function change() {
    setBusy(true)
    setError('')
    try {
      const res = await fetch(endpoint + (contact ? '?id=' + encodeURIComponent(contact.id) : ''), {
        method: contact ? 'DELETE' : 'POST',
        headers: { ...authorization(heard), 'Content-Type': 'application/json' },
        body: contact ? undefined : JSON.stringify({ handle, actor }),
      })
      if (!res.ok) {
        setError(
          res.status === 403
            ? 'Enable your public Heard profile to follow this account.'
            : res.status === 400
              ? 'This account may have changed. Search again.'
              : 'Could not update following. Try again.',
        )
        return
      }
      setContact(contact ? null : await res.json())
      refreshFollowing()
    } catch {
      setError('Could not connect. Try again.')
    } finally {
      setBusy(false)
    }
  }
  if (inList && !contact) return null
  return (
    <li className="flex flex-wrap items-center gap-x-3 py-2 text-sm">
      <a
        href={account.profile || actor}
        title={'@' + handle}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-11 min-w-0 flex-1 items-center gap-3 hover:underline"
      >
        <Avatar
          heard={null}
          mxc={null}
          name={name || handle}
          src={account.avatar ?? undefined}
          size={40}
        />
        <span className="min-w-0">
          <span className="block truncate font-medium">{name || handle.split('@')[0]}</span>
          <span className="block truncate text-xs text-gray-500 dark:text-gray-400">@{handle}</span>
          <AccountBadge heard={heard} author={actor} kind={account.accountType} />
        </span>
      </a>
      <button
        type="button"
        disabled={busy}
        onClick={() => void change()}
        aria-label={action + ' @' + handle}
        title={action}
        className="min-h-11 shrink-0 rounded-full border px-3 text-sm disabled:opacity-50"
      >
        {busy ? 'Saving…' : !contact ? 'Follow' : accepted ? 'Following' : 'Requested'}
      </button>
      {contact && accepted ? (
        <RepostPreference
          key={contact.id}
          heard={heard}
          actor={actor}
          source={contact.id}
          label={'@' + handle}
        />
      ) : (
        <div className="w-full pl-12">
          <ProfileFilter heard={heard} actor={actor} label={'@' + handle} />
        </div>
      )}
      {error && (
        <p className="w-full" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}
