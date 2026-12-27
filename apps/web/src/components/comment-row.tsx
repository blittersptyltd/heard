'use client'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { isAgentUserId, isPersonaUserId, localpart, type HeardClient } from '@heard/core'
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
        className="block min-w-0 truncate font-medium underline decoration-current/30 underline-offset-2 hover:decoration-current focus:decoration-current"
      />
    </span>
  )
}

/** Shared comment layout keeps long author names above the message, with feedback beside it. */
export function CommentRow({
  author,
  body,
  renderedBody,
  feedback,
  id,
  edited = false,
  onSave,
  attachment,
}: {
  author: ReactNode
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
      className="flex items-center gap-2 rounded-lg text-sm outline-none"
    >
      <div
        className="min-w-0 flex-1 rounded-2xl bg-gray-100 p-3 [overflow-wrap:anywhere] dark:bg-gray-800"
        data-testid="comment-bubble"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">{author}</div>
          {onSave && !editing && (
            <button
              ref={editButton}
              type="button"
              aria-label="Edit comment"
              className="-my-2 -mr-1 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full text-xs text-gray-600 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-offset-2 dark:text-gray-300 dark:hover:bg-gray-700"
              onClick={() => {
                setDraft(body)
                setError('')
                setEditing(true)
              }}
            >
              Edit
            </button>
          )}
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
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{renderedBody ?? body}</p>
            )}
            {attachment}
            {edited && <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Edited</p>}
          </>
        )}
      </div>
      {feedback}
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
