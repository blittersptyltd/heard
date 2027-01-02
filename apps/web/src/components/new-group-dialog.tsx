'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { GROUP_CHAT_MIN_MEMBERS, type HeardClient } from '@heard/core'
import type { Contact, NewGroupChat } from '@/lib/client/group-chat'
import { GroupMemberPicker } from './group-member-picker'
import { GroupDetailsStep, draftCrop, type PictureDraft } from './group-details-step'

export type NewGroupStep = 'members' | 'details'

/**
 * New group chat: a dialog on tablet and desktop, a full-screen sheet on phones. Step 1 picks members
 * (at least one), step 2 takes an optional picture and the name, then Create. Escape or Cancel
 * closes it; focus stays inside while it is open.
 */
export function NewGroupDialog({
  heard,
  contacts,
  onClose,
  onCreate,
  initialStep = 'members',
  initialSelected = [],
  initialName = '',
  initialPicture = null,
}: {
  heard: HeardClient | null
  contacts: Contact[]
  onClose: () => void
  /** Creates the group; rejects with a readable message on failure. */
  onCreate: (input: NewGroupChat) => Promise<void>
  initialStep?: NewGroupStep
  initialSelected?: string[]
  initialName?: string
  initialPicture?: PictureDraft | null
}) {
  const id = useId()
  const titleId = `${id}-title`
  const searchId = `${id}-search`
  const nameId = `${id}-name`
  const panel = useRef<HTMLDivElement>(null)
  const [step, setStep] = useState<NewGroupStep>(initialStep)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelected))
  const [query, setQuery] = useState('')
  const [name, setName] = useState(initialName)
  const [picture, setPictureState] = useState<PictureDraft | null>(initialPicture)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pictureSrc = useRef<string | null>(initialPicture?.src ?? null)

  function setPicture(next: PictureDraft | null) {
    const old = pictureSrc.current
    if (old && old !== next?.src && old.startsWith('blob:')) URL.revokeObjectURL(old)
    pictureSrc.current = next?.src ?? null
    setPictureState(next)
  }
  useEffect(
    () => () => {
      if (pictureSrc.current?.startsWith('blob:')) URL.revokeObjectURL(pictureSrc.current)
    },
    [],
  )

  useEffect(() => {
    const target = document.getElementById(step === 'members' ? searchId : nameId)
    target?.focus({ preventScroll: true })
  }, [step, searchId, nameId])

  // The page behind stays still while the sheet is open.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
    }
  }, [])

  const members = contacts.filter((c) => selected.has(c.userId))
  const canNext = members.length >= GROUP_CHAT_MIN_MEMBERS
  const canCreate = canNext && name.trim().length > 0 && !busy

  function toggle(userId: string) {
    setSelected((old) => {
      const next = new Set(old)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  async function create() {
    if (!canCreate) {
      if (!name.trim()) setError('Give the group chat a name.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await onCreate({
        name: name.trim(),
        members: members.map((m) => m.userId),
        picture: picture ? { file: picture.file, crop: draftCrop(picture) } : null,
      })
    } catch (err) {
      setError(
        err instanceof Error && err.message ? err.message : 'Could not create the group chat.',
      )
      setBusy(false)
    }
  }

  function onKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault()
      onClose()
      return
    }
    if (event.key !== 'Tab' || !panel.current) return
    const focusable = Array.from(
      panel.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]):not([type="file"]), [href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null)
    const first = focusable[0]
    const last = focusable.at(-1)
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/40 md:items-center md:p-6"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="new-group-dialog"
        onKeyDown={onKey}
        className="flex h-full w-full flex-col bg-white text-gray-900 md:h-auto md:max-h-[min(44rem,90vh)] md:max-w-lg md:rounded-2xl md:shadow-2xl dark:bg-gray-950 dark:text-gray-100"
      >
        <div className="flex items-center gap-2 border-b border-gray-200 px-2 py-2 dark:border-gray-800">
          <button
            type="button"
            disabled={busy}
            onClick={() => (step === 'details' ? setStep('members') : onClose())}
            aria-label={step === 'details' ? 'Back to members' : 'Cancel new group chat'}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-gray-500/10"
          >
            <svg
              aria-hidden="true"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {step === 'details' ? <path d="m15 18-6-6 6-6" /> : <path d="m6 6 12 12M18 6 6 18" />}
            </svg>
          </button>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-lg font-semibold">
              {step === 'members' ? 'New group chat' : 'Group chat details'}
            </h2>
            <p className="text-xs text-gray-600 dark:text-gray-400">
              {step === 'members' ? 'Step 1 of 2 · Add members' : 'Step 2 of 2 · Picture and name'}
            </p>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4 md:min-h-[28rem]">
          {step === 'members' ? (
            <GroupMemberPicker
              heard={heard}
              contacts={contacts}
              selected={selected}
              onToggle={toggle}
              query={query}
              onQuery={setQuery}
              searchId={searchId}
            />
          ) : (
            <GroupDetailsStep
              name={name}
              onName={(value) => {
                setName(value)
                if (error) setError('')
              }}
              picture={picture}
              onPicture={setPicture}
              memberNames={members.map((m) => m.name)}
              nameId={nameId}
              busy={busy}
            />
          )}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-gray-200 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-gray-800">
          {error && (
            <p role="alert" className="mr-auto text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          {step === 'members' ? (
            <button
              type="button"
              disabled={!canNext}
              onClick={() => setStep('details')}
              className="heard-glass-action min-h-11 px-6 text-sm font-medium disabled:opacity-40"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              disabled={!canCreate}
              onClick={() => void create()}
              className="min-h-11 rounded-full bg-indigo-600 px-6 text-sm font-medium text-white disabled:opacity-40"
            >
              {busy ? 'Creating…' : 'Create group chat'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
