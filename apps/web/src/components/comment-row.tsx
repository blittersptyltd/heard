'use client'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { isAgentUserId, isPersonaUserId, localpart, type HeardClient } from '@heard/core'
import { CommentActions } from './comment-thread'
import { when } from '@/lib/post-time'
import { Avatar } from './person'
import { ProfileHoverLink } from './profile-hover-link'
import { EmojiPicker } from './emoji-picker'

/** A commenter's small avatar and name. The avatar is decorative: the name sits beside it. */
export function CommentAuthor({
  heard,
  userId,
  name,
  avatarMxc,
}: {
  heard: HeardClient
  userId: string
  name: string | null
  avatarMxc: string | null
}) {
  const fallbackName =
    name ||
    (isPersonaUserId(userId)
      ? 'AI persona'
      : isAgentUserId(userId)
        ? 'AI agent'
        : localpart(userId))
  return (
    <span
      data-testid="comment-author"
      className="inline-flex min-w-0 max-w-full items-center gap-2"
    >
      <Avatar heard={heard} mxc={avatarMxc} userId={userId} name={fallbackName} size={24} />
      <ProfileHoverLink
        heard={heard}
        userId={userId}
        fallbackName={fallbackName}
        className="block min-w-0 truncate font-semibold hover:underline focus:underline"
      />
      {isAgentUserId(userId) && (
        <span className="shrink-0 rounded-md bg-current/10 px-2 py-1 text-xs font-medium">
          Automated
        </span>
      )}
    </span>
  )
}

/** Shared comment layout keeps long author names above the message, with actions below. */
export function CommentRow({
  author,
  timestamp,
  body,
  renderedBody,
  feedback,
  id,
  edited = false,
  onSave,
  attachment,
}: {
  author: ReactNode
  timestamp?: number
  body: string
  renderedBody?: ReactNode
  /** Shown under the text, e.g. the link card the commenter attached. */
  attachment?: ReactNode
  feedback?: ReactNode
  id?: string
  edited?: boolean
  onSave?: (body: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(body)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const editButton = useRef<HTMLButtonElement>(null)
  const editor = useRef<HTMLTextAreaElement>(null)
  function closeEditor() {
    setEditing(false)
    setError('')
    requestAnimationFrame(() => editButton.current?.focus())
  }
  async function save(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!onSave || !draft.trim() || saving) return
    setSaving(true)
    setError('')
    try {
      await onSave(draft.trim())
      closeEditor()
    } catch {
      setError('Could not save your comment. Your changes are still here. Try again.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div
      id={id}
      tabIndex={-1}
      data-testid="comment"
      className="min-w-0 rounded-lg text-base outline-none"
    >
      <div className="min-w-0 [overflow-wrap:anywhere]" data-testid="comment-bubble">
        <div className="flex min-h-8 flex-wrap items-center gap-x-2 text-sm">
          <div className="flex min-w-0 max-w-full items-center">{author}</div>
          {timestamp !== undefined && Number.isFinite(timestamp) && (
            <time
              title={new Date(timestamp).toLocaleString()}
              dateTime={new Date(timestamp).toISOString()}
              suppressHydrationWarning
              className="shrink-0 text-xs text-gray-500 dark:text-gray-400"
            >
              · {when(timestamp)}
            </time>
          )}
          {edited && <span className="text-xs text-gray-500 dark:text-gray-400">Edited</span>}
        </div>
        {editing ? (
          <form
            onSubmit={save}
            data-comment-editor
            className="mt-3 space-y-2"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                if (!saving) closeEditor()
              }
            }}
          >
            <label className="block text-sm">
              Edit comment
              <textarea
                ref={editor}
                autoFocus
                value={draft}
                maxLength={20_000}
                rows={3}
                disabled={saving}
                onChange={(event) => setDraft(event.target.value)}
                className="mt-1 block w-full resize-y rounded-xl border border-gray-300 bg-white p-3 text-base dark:border-gray-600 dark:bg-gray-900"
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <EmojiPicker
                target={editor}
                value={draft}
                onChange={setDraft}
                maxLength={20_000}
                disabled={saving}
                placement="below"
                align="start"
                className="mr-auto"
              />
              <button
                type="button"
                disabled={saving}
                onClick={closeEditor}
                className="min-h-11 rounded-full px-4 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !draft.trim() || draft.trim() === body}
                className="heard-glass-action min-h-11 px-4 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
            </div>
          </form>
        ) : (
          <>
            {renderedBody !== null && (
              <p className="mt-1 whitespace-pre-wrap leading-snug">{renderedBody ?? body}</p>
            )}
            {attachment}
          </>
        )}
      </div>
      <CommentActions>
        {onSave && !editing && (
          <button
            ref={editButton}
            type="button"
            aria-label="Edit comment"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-sm text-gray-600 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-gray-300 dark:hover:bg-gray-700"
            onClick={() => {
              setDraft(body)
              setError('')
              setEditing(true)
            }}
          >
            Edit
          </button>
        )}
        {feedback}
      </CommentActions>
    </div>
  )
}

export const MAX_COMMENT_PHOTOS = 4
/** Photos waiting to go out with a comment, each removable before sending. */
export function CommentPhotoTray({
  previews,
  names,
  disabled = false,
  onRemove,
}: {
  previews: string[]
  names: string[]
  disabled?: boolean
  onRemove: (index: number) => void
}) {
  if (!previews.length) return null
  return (
    <ul className="flex w-full flex-wrap gap-3 pt-2" data-testid="comment-photos">
      {previews.map((src, index) => (
        <li key={`${index}:${src}`} className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
          <img
            src={src}
            alt={`Photo ${index + 1}: ${names[index] || 'pasted image'}`}
            className="h-16 w-16 rounded-lg object-cover"
          />
          <button
            type="button"
            aria-label={`Remove photo ${index + 1}`}
            disabled={disabled}
            onClick={() => onRemove(index)}
            className="absolute -right-3 -top-3 inline-flex h-8 w-8 items-center justify-center rounded-full bg-gray-900 text-base text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
