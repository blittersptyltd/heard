'use client'

import { useId, useRef, useState } from 'react'
import { herdTagsSchema, MAX_HERD_TAGS, normalizeHerdTag } from '@/lib/herd-tags'

export function HerdTags({ tags = [] }: { tags?: string[] }) {
  if (!tags.length) return null
  return (
    <ul aria-label="Community tags" className="flex flex-wrap gap-2">
      {tags.map((tag) => (
        <li
          key={tag}
          className="max-w-full rounded-full border border-gray-500/30 px-3 py-1 text-xs [overflow-wrap:anywhere]"
        >
          {tag}
        </li>
      ))}
    </ul>
  )
}

export function HerdTagsField({
  value = [],
  onChange,
  disabled = false,
}: {
  value?: string[]
  onChange: (tags: string[]) => void
  disabled?: boolean
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  function add(text: string) {
    const parts = text.split(/[,\n]/).map(normalizeHerdTag).filter(Boolean)
    const result = herdTagsSchema.safeParse([...new Set([...value, ...parts])])
    const message = result.success ? '' : 'Use up to 12 tags, with 40 characters or fewer per tag.'
    setError(message)
    input.current?.setCustomValidity(message)
    if (!result.success) return
    onChange(result.data)
    setDraft('')
  }
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        Tags (optional)
      </label>
      <div className={value.length ? 'mt-2 flex flex-wrap gap-2' : 'hidden'}>
        {value.map((tag) => (
          <button
            key={tag}
            type="button"
            disabled={disabled}
            aria-label={`Remove tag ${tag}`}
            className="inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-gray-500/30 px-3 text-sm"
            onClick={() => {
              onChange(value.filter((item) => item !== tag))
              setError('')
              input.current?.setCustomValidity('')
            }}
          >
            <span className="[overflow-wrap:anywhere]">{tag}</span>
            <span aria-hidden="true">×</span>
          </button>
        ))}
      </div>
      <input
        ref={input}
        id={id}
        aria-label="Community tags"
        aria-describedby={`${id}-hint ${id}-error`}
        aria-invalid={!!error}
        disabled={disabled}
        value={draft}
        placeholder="e.g. AI, local models, technology"
        className="mt-2 min-h-11 w-full rounded-lg border border-gray-500/30 bg-transparent px-3 text-base"
        onChange={(event) => {
          setDraft(event.target.value)
          setError('')
          input.current?.setCustomValidity('')
        }}
        onBlur={() => {
          if (draft.trim()) add(draft)
        }}
        onKeyDown={(event) => {
          if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ',')) {
            event.preventDefault()
            add(draft)
          }
        }}
        onPaste={(event) => {
          const text = event.clipboardData.getData('text')
          if (/[,\n]/.test(text)) {
            event.preventDefault()
            add(draft + text)
          }
        }}
      />
      <p id={`${id}-hint`} className="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Press Enter or comma to add a tag. {value.length}/{MAX_HERD_TAGS}. Public communities can be
        found by these tags.
      </p>
      <p
        id={`${id}-error`}
        role={error ? 'alert' : undefined}
        className="text-sm text-red-600 dark:text-red-400"
      >
        {error}
      </p>
    </div>
  )
}
