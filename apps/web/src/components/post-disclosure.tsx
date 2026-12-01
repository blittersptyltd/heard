'use client'

import { useState, type ReactNode } from 'react'
import { MAX_CONTENT_WARNING, type PostWarnings } from '@heard/core/post-identity'

export function PostWarningFields({
  value,
  onChange,
  disabled,
}: {
  value: PostWarnings
  onChange: (value: PostWarnings) => void
  disabled: boolean
}) {
  return (
    <details className="my-2 text-sm">
      <summary className="min-h-11 w-fit cursor-pointer py-3 font-medium">
        Content warning and sensitive media
      </summary>
      <label className="block">
        Content warning
        <input
          type="text"
          maxLength={MAX_CONTENT_WARNING}
          disabled={disabled}
          className="mt-1 block min-h-11 w-full rounded-lg border border-current/25 px-3 text-base"
          placeholder="e.g. Season finale spoilers"
          value={value.contentWarning ?? ''}
          onChange={(e) => onChange({ ...value, contentWarning: e.target.value })}
        />
      </label>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          checked={!!value.sensitive}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, sensitive: e.target.checked })}
        />
        Mark media as sensitive
      </label>
    </details>
  )
}

type DisclosureProps = PostWarnings & { children: ReactNode; caption?: ReactNode }

/** Hidden media is unmounted, including posters, galleries and third-party embeds. */
export function PostDisclosure({ contentWarning, sensitive, caption, children }: DisclosureProps) {
  if (!contentWarning && !sensitive) return <>{children}</>
  return (
    <Disclosure
      key={JSON.stringify([contentWarning, sensitive])}
      contentWarning={contentWarning}
      sensitive={sensitive}
      caption={caption}
    >
      {children}
    </Disclosure>
  )
}

function Disclosure({ contentWarning, caption, children }: DisclosureProps) {
  const [open, setOpen] = useState(false)
  const subject = contentWarning ? 'post' : 'media'
  return (
    <>
      {!open && !contentWarning && caption}
      <div className="relative z-20 mx-3 my-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-current/20 px-3 py-1 text-sm">
        <span className="min-w-0 break-words">{contentWarning || 'Sensitive media'}</span>
        <button
          type="button"
          aria-expanded={open}
          className="pointer-events-auto min-h-11 underline underline-offset-2"
          onClick={(event) => {
            event.stopPropagation()
            setOpen(!open)
          }}
        >
          {open ? 'Hide' : 'Show'} {subject}
        </button>
      </div>
      {open && children}
    </>
  )
}
