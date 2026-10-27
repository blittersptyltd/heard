'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { localpart, type HeardClient } from '@heard/core'
import { searchAi } from '@/lib/client/ai-directory'
import { Avatar } from '@/components/person'
import { ProfileHoverLink } from '@/components/profile-hover-link'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function MentionText({
  heard,
  body,
  mentions,
}: {
  heard: HeardClient
  body: string
  mentions: string[]
}) {
  const handles = useMemo(
    () => new Map(mentions.map((userId) => [`@${localpart(userId)}`.toLowerCase(), userId])),
    [mentions],
  )
  if (!handles.size) return body
  const pattern = new RegExp(
    `(${[...handles.keys()].map(escapeRegExp).join('|')})(?![a-z0-9._-])`,
    'gi',
  )
  return body.split(pattern).map((part, index) => {
    const userId = handles.get(part.toLowerCase())
    if (!userId) return part
    return (
      <ProfileHoverLink
        key={`${userId}:${index}`}
        heard={heard}
        userId={userId}
        className="font-medium underline decoration-current/40 underline-offset-2 hover:decoration-current focus:decoration-current"
      />
    )
  })
}

interface MentionOption {
  userId: string
  name: string
  avatarUrl: string | null
}

/** A selected tag is an explicit account reference, never inferred from arbitrary text. */
export function activeMentionIds(body: string, mentions: string[]): string[] {
  return mentions.filter((id) =>
    new RegExp(`(?:^|\\s)@${escapeRegExp(localpart(id))}(?![a-z0-9._-])`, 'i').test(body),
  )
}

/** Suggestions open above the comment composer to stay clear of the mobile keyboard. */
export function CommentMentionInput({
  heard,
  value,
  mentions,
  onChange,
  disabled,
}: {
  heard: HeardClient
  value: string
  mentions: string[]
  onChange: (value: string, mentions: string[]) => void
  disabled?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState<string | null>(null)
  const [result, setResult] = useState<{
    query: string
    options: MentionOption[]
    failed: boolean
  } | null>(null)
  const [selected, setSelected] = useState(0)
  const options = result?.query === query ? result.options : []
  const expanded = query !== null && !disabled

  function updateQuery(element: HTMLInputElement) {
    const beforeCursor = element.value.slice(0, element.selectionStart ?? element.value.length)
    setQuery(beforeCursor.match(/(?:^|\s)@([a-z0-9._-]{1,64})$/i)?.[1] ?? null)
    setSelected(0)
  }

  useEffect(() => {
    if (!query) return
    let cancelled = false
    const timer = setTimeout(async () => {
      try {
        const [people, agents] = await Promise.allSettled([
          heard.matrix.searchUserDirectory({ term: query, limit: 8 }),
          searchAi(heard, query, 0),
        ])
        if (cancelled) return
        const found = [
          ...(people.status === 'fulfilled'
            ? people.value.results.map((entry) => ({
                userId: entry.user_id,
                name: entry.display_name?.trim() || localpart(entry.user_id),
                avatarUrl: entry.avatar_url ?? null,
              }))
            : []),
          ...(agents.status === 'fulfilled'
            ? agents.value.map((entry) => ({
                userId: entry.userId,
                name: entry.name,
                avatarUrl: entry.avatarMxc,
              }))
            : []),
        ]
        setResult({
          query,
          options: [...new Map(found.map((item) => [item.userId, item])).values()]
            .filter((item) => item.userId !== heard.userId)
            .slice(0, 8),
          failed: people.status === 'rejected' && agents.status === 'rejected',
        })
      } catch {
        if (!cancelled) setResult({ query, options: [], failed: true })
      }
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [heard, query])

  function choose(option: MentionOption) {
    const element = input.current
    if (!element || !query) return
    const cursor = element.selectionStart ?? value.length
    const start = cursor - query.length - 1
    const handle = `@${localpart(option.userId)} `
    const end = cursor + (value.slice(cursor).match(/^[a-z0-9._-]*/i)?.[0].length ?? 0)
    const next = `${value.slice(0, start)}${handle}${value.slice(end)}`
    onChange(next, activeMentionIds(next, [...new Set([...mentions, option.userId])]))
    setQuery(null)
    requestAnimationFrame(() => {
      element.focus({ preventScroll: true })
      element.setSelectionRange(start + handle.length, start + handle.length)
    })
  }

  return (
    <div
      className="relative min-w-0 flex-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setQuery(null)
      }}
    >
      {expanded && (
        <div className="absolute bottom-full left-0 z-30 mb-2 max-h-[min(16rem,35dvh)] w-full min-w-0 overflow-y-auto overscroll-contain rounded-xl border border-gray-200 bg-white p-1 shadow-lg dark:border-gray-700 dark:bg-gray-900">
          <div id={id} role="listbox" aria-label="People to tag">
            {options.map((option, index) => (
              <button
                key={option.userId}
                id={`${id}-${index}`}
                type="button"
                role="option"
                aria-selected={selected === index}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-lg p-2 text-left ${selected === index ? 'bg-gray-100 dark:bg-gray-800' : ''}`}
              >
                <Avatar heard={heard} mxc={option.avatarUrl} name={option.name} size={36} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{option.name}</span>
                  <span className="block truncate text-xs text-gray-500">{option.userId}</span>
                </span>
              </button>
            ))}
          </div>
          {!options.length && (
            <p role="status" className="p-2 text-sm text-gray-500">
              {result?.query !== query
                ? 'Looking for people…'
                : result.failed
                  ? 'Could not load people. Try typing the name again.'
                  : 'No people found.'}
            </p>
          )}
        </div>
      )}
      <input
        ref={input}
        aria-label="Add a comment"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-activedescendant={expanded && options[selected] ? `${id}-${selected}` : undefined}
        value={value}
        disabled={disabled}
        maxLength={20_000}
        onChange={(event) => {
          onChange(event.target.value, activeMentionIds(event.target.value, mentions))
          updateQuery(event.target)
        }}
        onClick={(event) => updateQuery(event.currentTarget)}
        onKeyUp={(event) => {
          if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            updateQuery(event.currentTarget)
        }}
        onKeyDown={(event) => {
          if (!expanded || event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            setQuery(null)
          }
          if (options.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault()
            setSelected(
              (current) =>
                (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length,
            )
          }
          if (event.key === 'Enter' && options[selected]) {
            event.preventDefault()
            choose(options[selected]!)
          }
        }}
        placeholder="Add a comment"
        autoComplete="off"
        className="h-11 w-full min-w-0 rounded-full border border-gray-300 bg-white px-3 text-base dark:border-gray-700 dark:bg-gray-900"
      />
    </div>
  )
}
