'use client'
import { withPublicationMetadata } from '@/lib/client/publication-metadata'
import { useState, useEffect } from 'react'
import type { HeardClient, HeardPost } from '@heard/core'
import {
  display,
  labels,
  initialPolicy,
  reportReason,
  type Origin,
  type Ruling,
  type Policy,
} from '@/lib/automation'
import { operatorHeaders } from '@/lib/client/operator-api'
type Rules = Pick<Policy, 'generated' | 'features' | 'automation' | 'declaration'>
export async function readRules(): Promise<Rules> {
  const res = await fetch('/api/automation', { cache: 'no-store' })
  if (!res.ok) throw Error('Could not check posting rules. Try again.')
  return res.json()
}
export function useRules() {
  const [rules, setRules] = useState<Rules>(() =>
    initialPolicy(process.env.NEXT_PUBLIC_SERVER_NAME ?? ''),
  )
  useEffect(() => {
    let active = true
    const read = () =>
      void readRules()
        .then((r) => {
          if (active) setRules(r)
        })
        .catch(() => {})
    read()
    const interval = setInterval(read, 60000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [])
  return rules
}
export function DisclosureFields({
  value = {},
  media = [],
  onChange,
  required,
  blocked,
  disabled,
}: {
  value?: Origin
  media?: string[]
  onChange: (v: Origin) => void
  required: boolean
  blocked: boolean
  disabled: boolean
}) {
  const selected = value.aiMedia ?? []
  const row = 'flex min-h-11 items-center gap-2'
  return (
    <fieldset
      disabled={disabled}
      className="my-3 rounded-xl border border-current/15 px-3 py-1 text-sm"
    >
      <legend className="px-1 font-medium">Did you use AI to generate any of this post?</legend>
      <p className="mt-1 text-muted-foreground">
        {blocked
          ? 'This server blocks AI-generated work.'
          : 'Mark generated text and each generated attachment separately.'}
      </p>
      <label className={row}>
        <input
          type="checkbox"
          checked={!!value.aiText}
          onChange={(e) => onChange({ ...value, aiText: e.target.checked, declared: false })}
        />
        AI-generated text
      </label>
      {media.map((name, i) => (
        <label key={i} className={row}>
          <input
            type="checkbox"
            checked={selected.includes(i)}
            onChange={(e) =>
              onChange({
                ...value,
                aiMedia: e.target.checked ? [...selected, i] : selected.filter((n) => n !== i),
                declared: false,
              })
            }
          />
          <span className="min-w-0 break-all">AI-generated {name}</span>
        </label>
      ))}
      {required && (
        <label className={row}>
          <input
            type="checkbox"
            checked={!!value.declared}
            required
            onChange={(e) => onChange({ ...value, declared: e.target.checked })}
          />
          I’ve declared all AI-generated work in this post.
        </label>
      )}
    </fieldset>
  )
}
export function OriginLabels({ origin, remote = false }: { origin?: Origin; remote?: boolean }) {
  const text = labels(origin ?? {})
  if (!text.length && !remote) return null
  return (
    <span className="flex flex-wrap gap-1 px-3 py-1 text-xs font-medium">
      {(text.length ? text : ['Unclassified']).map((t) => (
        <span className="rounded-md bg-current/10 px-2 py-1" key={t}>
          {t}
        </span>
      ))}
    </span>
  )
}
function call(heard: HeardClient, input: unknown) {
  return fetch('/api/automation', {
    method: 'POST',
    headers: { ...operatorHeaders(heard), 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
}
export function useModeratedPosts(heard: HeardClient, posts: HeardPost[]) {
  const rules = useRules()
  const [actions, setActions] = useState(new Map<string, Ruling>())
  const key = JSON.stringify(
    posts.filter((p) => !p.remote && !p.wasEncrypted).map((p) => p.originalId ?? p.eventId),
  )
  useEffect(() => {
    let active = true
    const ids = JSON.parse(key) as string[]
    if (!ids.length) return
    async function read() {
      const next = new Map<string, Ruling>()
      for (let i = 0; i < ids.length; i += 500) {
        const response = await call(heard, { events: ids.slice(i, i + 500) })
        if (!response.ok) return
        for (const row of await response.json()) next.set(row.id, row)
      }
      if (active) setActions(next)
    }
    const reload = () => void read().catch(() => {})
    reload()
    const interval = setInterval(reload, 30000)
    return () => {
      active = false
      clearInterval(interval)
    }
  }, [heard, key])
  return posts.flatMap((item) => {
    if (item.remote) return [item]
    const post = withPublicationMetadata(heard, item)
    const ruling = actions.get(post.originalId ?? post.eventId)
    if (!post.disclosure && !post.via && !ruling) return [post]
    const result = display(
      rules,
      { ...post.disclosure, ...(post.via && { assistant: true }) },
      ruling,
    )
    return result.visible ? [{ ...post, disclosure: result.origin }] : []
  })
}
export function reportOption(
  heard: HeardClient,
  eventId: string,
  author: string,
  roomId: string,
  notify: (text: string) => void,
) {
  return {
    id: 'automation',
    label: reportReason,
    onSelect: async () => {
      const evidence = window.prompt(
        'What did you notice? Provide evidence or a public source. Do not include private messages. Reporting starts a review and leaves the post visible.',
      )
      if (!evidence?.trim()) return
      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          headers: { ...operatorHeaders(heard), 'content-type': 'application/json' },
          body: JSON.stringify({
            category: 'automation',
            roomId,
            eventId,
            reportedUserId: author,
            reason: reportReason + ' · ' + evidence.trim().slice(0, 950),
          }),
        })
        if (!res.ok) throw Error()
        notify('Report sent for review. The post remains visible.')
      } catch {
        notify('Could not send your report. Try again.')
      }
    },
  }
}
export function Appeals({ heard }: { heard: HeardClient }) {
  const [items, set] = useState<(Ruling & { id: number })[]>([])
  const [notice, say] = useState('')
  useEffect(() => {
    void call(heard, { action: 'decisions' })
      .then(async (r) => {
        if (r.ok) set(await r.json())
        else throw Error()
      })
      .catch(() => say('Could not load decisions.'))
  }, [heard])
  return (
    <details className="rounded-2xl border border-current/20 p-4 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-medium">
        Moderation decisions and appeals
      </summary>
      {!items.length && !notice && <p>No decisions to show.</p>}
      {items.map((r) => (
        <form
          key={r.id}
          className="space-y-2 py-2"
          onSubmit={async (e) => {
            e.preventDefault()
            const reason = new FormData(e.currentTarget).get('reason')
            const result = await call(heard, { appeal: r.id, reason }).catch(() => null)
            say(
              result?.ok
                ? 'Appeal sent for review.'
                : result?.status === 409
                  ? 'Already appealed.'
                  : 'Could not submit appeal.',
            )
          }}
        >
          <p className="break-all">
            #{r.id} · {r.outcome} · {r.event_id}
          </p>
          <p>{r.resolution}</p>
          <label className="block">
            Why should this decision change?
            <textarea
              name="reason"
              required
              maxLength={900}
              className="block w-full rounded-lg border bg-background p-2 text-base"
            />
          </label>
          <button className="min-h-11 rounded-full border px-4">Appeal decision</button>
        </form>
      ))}
      <p role="status">{notice}</p>
    </details>
  )
}
