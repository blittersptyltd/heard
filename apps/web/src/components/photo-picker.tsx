'use client'

import { useRef } from 'react'

/** A photo button that opens the camera roll on iPhone and returns the picked files. */
export function PhotoPicker({
  id,
  testId,
  multiple = false,
  disabled,
  onPick,
  video = false,
  compact = false,
  describedBy,
}: {
  describedBy?: string
  compact?: boolean
  video?: boolean
  id: string
  testId?: string
  multiple?: boolean
  disabled?: boolean
  onPick: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      {compact ? (
        <button
          type="button"
          aria-label={video ? 'Attach photo or video' : 'Attach photo'}
          title={video ? 'Attach photo or video' : 'Attach photo'}
          aria-describedby={describedBy}
          disabled={disabled}
          onClick={() => input.current?.click()}
          className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-gray-300 disabled:opacity-50 dark:border-gray-700"
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m21 11-8.5 8.5a6 6 0 0 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 0 1-2.9-2.9L15 6.6" />
          </svg>
        </button>
      ) : (
        <label
          htmlFor={id}
          aria-disabled={disabled}
          className="inline-flex h-10 cursor-pointer items-center rounded-full border border-gray-300 px-3 text-sm dark:border-gray-700"
        >
          {video ? 'Photo or video' : 'Photo'}
        </label>
      )}
      <input
        ref={input}
        id={id}
        data-testid={testId}
        type="file"
        accept={video ? 'image/*,video/*' : 'image/*'}
        multiple={multiple}
        disabled={disabled}
        className={compact ? 'hidden' : 'sr-only'}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) onPick(files)
        }}
      />
    </>
  )
}
