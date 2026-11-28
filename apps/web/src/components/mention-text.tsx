'use client'

import { useId, useMemo, useRef, useState } from 'react'
import { EmojiPicker } from '@/components/emoji-picker'
import { localpart, type HeardClient } from '@heard/core'
import {
  useMentionSearch,
  type MentionOption,
  type MentionSearchStatus as SearchStatus,
} from '@/lib/client/mention-search'
import { Avatar } from '@/components/person'
import { ProfileHoverLink } from '@/components/profile-hover-link'
import { LinkedText } from '@/components/link-preview'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function MentionText({
  heard,
  body,
  mentions,
  links = false,
}: {
  heard: HeardClient
  body: string
  mentions: string[]
  /** Make explicit http(s) links clickable (comments). Off where the text sits inside a link. */
  links?: boolean
}) {
  const handles = useMemo(
    () => new Map(mentions.map((userId) => [`@${localpart(userId)}`.toLowerCase(), userId])),
    [mentions],
  )
  const plain = (text: string, key?: string) =>
    links ? <LinkedText key={key} text={text} /> : text
  if (!handles.size) return plain(body)
  const pattern = new RegExp(
    `(${[...handles.keys()].map(escapeRegExp).join('|')})(?![a-z0-9._-])`,
    'gi',
  )
  return body.split(pattern).map((part, index) => {
    const userId = handles.get(part.toLowerCase())
    if (!userId) return plain(part, `text:${index}`)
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

/**
 * Feedback under @-mention suggestions: a spinner while a lookup runs (even when local
 * matches already show), then an empty state or an error when nothing matched.
 */
export function MentionSearchStatus({
  status,
  hasOptions,
}: {
  status: SearchStatus
  hasOptions: boolean
}) {
  if (status === 'searching')
    return (
      <p
        role="status"
        aria-live="polite"
        data-testid="mention-searching"
        className="flex items-center gap-2 p-2 text-sm text-gray-500"
      >
        <span
          aria-hidden="true"
          className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300"
        />
        Searching…
      </p>
    )
  if (hasOptions || status === 'idle') return null
  return (
    <p role="status" aria-live="polite" className="p-2 text-sm text-gray-500">
      {status === 'failed' ? 'Could not load people. Try typing the name again.' : 'No matches'}
    </p>
  )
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
  const [selected, setSelected] = useState(0)
  const { options, status } = useMentionSearch(heard, query)
  const expanded = query !== null && !disabled

  function updateQuery(element: HTMLInputElement) {
    const beforeCursor = element.value.slice(0, element.selectionStart ?? element.value.length)
    setQuery(beforeCursor.match(/(?:^|\s)@([a-z0-9._-]{1,64})$/i)?.[1] ?? null)
    setSelected(0)
  }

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
                <Avatar
                  heard={heard}
                  userId={option.userId}
                  mxc={option.avatarUrl}
                  name={option.name}
                  size={36}
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{option.name}</span>
                  <span className="block truncate text-xs text-gray-500">{option.userId}</span>
                </span>
              </button>
            ))}
          </div>
          <MentionSearchStatus status={status} hasOptions={options.length > 0} />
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
        className="h-11 w-full min-w-0 rounded-full border border-gray-300 bg-white py-0 pr-11 pl-3 text-base dark:border-gray-700 dark:bg-gray-900"
      />
      <EmojiPicker
        target={input}
        value={value}
        onChange={(next) => {
          onChange(next, activeMentionIds(next, mentions))
          setQuery(null)
        }}
        maxLength={20_000}
        disabled={disabled}
        className="!absolute top-0 right-0"
      />
    </div>
  )
}
