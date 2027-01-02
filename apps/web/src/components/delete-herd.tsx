'use client'

import { communityDiagnostic } from '@/lib/community-wording'
import { useEffect, useId, useRef, useState } from 'react'

/** Where to ask for a deleted community back (within 30 days). The mailbox is not set up yet. */
export const SUPPORT_EMAIL = 'support@heardme.app'

/** Same rule as deleteNameMatches in @heard/core (kept here so Storybook needs no client). */
function matches(name: string, typed: string): boolean {
  return name.trim().length > 0 && typed.trim() === name.trim()
}

/**
 * Delete community: a danger button that opens a confirmation dialog. The community's name must be typed
 * exactly before Delete community is enabled. The wording is precise about what Matrix allows: the community
 * is closed and archived for everyone now, and erased from the server later.
 */
export function DeleteHerd({
  name,
  onDelete,
  initiallyOpen = false,
  initialTyped = '',
}: {
  name: string
  onDelete: (typed: string) => Promise<void>
  /** Storybook: open with the dialog showing, and with text already typed. */
  initiallyOpen?: boolean
  initialTyped?: string
}) {
  const titleId = useId()
  const inputId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(initiallyOpen)
  const [typed, setTyped] = useState(initialTyped)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      element.showModal()
      // Open on the name field, not the support link above it.
      field.current?.focus()
    }
    if (!open && element.open) element.close()
  }, [open])
  const ready = matches(name, typed) && !busy
  async function confirm() {
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      await onDelete(typed)
      setOpen(false)
    } catch (e) {
      setError(
        e instanceof Error
          ? communityDiagnostic(e.message)
          : 'Could not delete the community. Try again.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        data-testid="delete-herd"
        aria-haspopup="dialog"
        onClick={() => {
          setTyped('')
          setError('')
          setOpen(true)
        }}
        className="h-12 w-full rounded-lg bg-red-700 text-base font-medium text-white"
      >
        Delete community
      </button>
      <dialog
        ref={dialog}
        className="post-composer-dialog delete-herd-dialog"
        aria-labelledby={titleId}
        data-testid="delete-herd-dialog"
        onClose={() => setOpen(false)}
      >
        <h2 id={titleId} className="break-words text-xl font-semibold">
          Delete {name}?
        </h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
          <li>Everyone is removed from the community and told it was deleted.</li>
          <li>
            It disappears from Find communities and the Communities feed, and its invite links stop
            working.
          </li>
          <li>Nobody can open, join or post in it again.</li>
        </ul>
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">
          A community can’t be erased instantly. Its posts are archived on the Heard server, out of
          everyone’s reach, and permanently erased later. Copies people already saved on their
          devices can’t be recalled. If this is a mistake, email{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">
            {SUPPORT_EMAIL}
          </a>{' '}
          within 30 days.
        </p>
        <label htmlFor={inputId} className="mt-4 block text-sm font-medium">
          Type <span className="font-semibold">{name}</span> to confirm
        </label>
        <input
          id={inputId}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          ref={field}
          data-testid="delete-herd-confirm"
          className="mt-1 h-12 w-full rounded-lg border border-gray-400 bg-transparent px-3 text-base"
        />
        {error ? (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="min-h-11 rounded-full border px-5 text-sm"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => void confirm()}
            data-testid="delete-herd-submit"
            className="min-h-11 rounded-full bg-red-700 px-5 text-sm font-medium text-white disabled:bg-gray-300 disabled:text-gray-600 dark:disabled:bg-gray-700 dark:disabled:text-gray-300"
          >
            {busy ? 'Deleting…' : 'Delete community'}
          </button>
        </div>
      </dialog>
    </>
  )
}

/** Shown on a deleted community's page, and for old links to it. */
export function DeletedHerdNotice({ name, by }: { name: string | null; by: string | null }) {
  return (
    <section
      data-testid="herd-deleted"
      className="home-controls mx-auto mt-6 max-w-xl dark:border-gray-800 dark:bg-gray-900 dark:text-gray-100"
    >
      <h1 className="text-xl font-semibold">This community was deleted</h1>
      <p className="mt-2 text-sm">
        {name ? `${name} was deleted` : 'It was deleted'}
        {by ? ` by ${by}` : ''}. Its posts are no longer available.
      </p>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
        Think this was a mistake? Email{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="underline">
          {SUPPORT_EMAIL}
        </a>
        .
      </p>
      <a href="/herds" className="mt-3 inline-flex min-h-11 items-center text-sm underline">
        Go to Communities
      </a>
    </section>
  )
}
