'use client'

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { HeardClient } from '@heard/core'
import { filterContacts, type Contact } from '@/lib/client/group-chat'
import { AiTag } from './ai-tag'
import { Avatar } from './person'

function PlusIcon({ size = 22 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

/**
 * Messages' round + button (44px, "New message"). It opens a menu: "New group" first, then a
 * searchable list of connections you can message. Arrow keys, Home and End move through the menu,
 * typing goes to the search, and Escape, Tab or a tap outside closes it.
 */
export function NewMessageMenu({
  heard,
  contacts,
  onNewGroup,
  onPick,
  busyUserId = null,
  defaultOpen = false,
}: {
  heard: HeardClient | null
  contacts: Contact[]
  onNewGroup: () => void
  /** Opens (or starts) the DM with this connection. */
  onPick: (userId: string) => void
  /** A DM being opened; its row says so and the menu ignores further picks. */
  busyUserId?: string | null
  /** Starts open (Storybook). */
  defaultOpen?: boolean
}) {
  const id = useId()
  const menuId = `${id}-menu`
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLUListElement>(null)
  const [open, setOpen] = useState(defaultOpen)
  const [query, setQuery] = useState('')
  const shown = filterContacts(contacts, query)

  function close(returnFocus = true) {
    setOpen(false)
    setQuery('')
    if (returnFocus) button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    if (!defaultOpen) search.current?.focus()
    const onPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open, defaultOpen])

  const items = () =>
    Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])

  function onPopoverKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    if (event.key === 'Tab') {
      close(false)
      return
    }
    const list = items()
    const current = list.indexOf(document.activeElement as HTMLElement)
    const inSearch = document.activeElement === search.current
    let next: number | null = null
    if (event.key === 'ArrowDown') next = inSearch ? 0 : Math.min(list.length - 1, current + 1)
    else if (event.key === 'ArrowUp') {
      if (current <= 0) {
        event.preventDefault()
        search.current?.focus()
        return
      }
      next = current - 1
    } else if (!inSearch && event.key === 'Home') next = 0
    else if (!inSearch && event.key === 'End') next = list.length - 1
    else if (
      !inSearch &&
      event.key.length === 1 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      // Typing anywhere in the menu searches.
      search.current?.focus()
      return
    }
    if (next === null || !list.length) return
    event.preventDefault()
    list[next]?.focus()
  }

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        data-testid="new-message"
        aria-label="New message"
        title="New message"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-gray-900 text-white shadow-sm hover:bg-gray-700 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-200"
      >
        <PlusIcon />
      </button>
      {open && (
        <div
          data-testid="new-message-menu"
          onKeyDown={onPopoverKey}
          className="absolute top-12 right-0 z-30 flex max-h-[min(32rem,70vh)] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900"
        >
          <div className="border-b border-gray-200 p-2 dark:border-gray-800">
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search connections"
              aria-label="Search connections"
              aria-controls={menuId}
              autoComplete="off"
              className="h-11 w-full rounded-full border border-gray-300 bg-transparent px-4 text-base dark:border-gray-700"
            />
          </div>
          <ul
            ref={menu}
            id={menuId}
            role="menu"
            aria-label="New message"
            className="min-h-0 flex-1 overflow-y-auto p-1"
          >
            <li role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                data-testid="new-group"
                onClick={() => {
                  close(false)
                  onNewGroup()
                }}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left font-medium hover:bg-gray-500/10 focus-visible:bg-gray-500/10"
              >
                <span
                  aria-hidden="true"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <circle cx="9" cy="8" r="3.2" />
                    <path d="M3 19c.6-3.2 3-5 6-5s5.4 1.8 6 5" />
                    <path d="M17 7v6M14 10h6" />
                  </svg>
                </span>
                New group
              </button>
            </li>
            <li
              role="separator"
              className="mx-3 my-1 border-t border-gray-200 dark:border-gray-800"
            />
            {shown.map((contact) => (
              <li role="none" key={contact.userId}>
                <button
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={busyUserId !== null || undefined}
                  onClick={() => {
                    if (busyUserId) return
                    onPick(contact.userId)
                  }}
                  className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-gray-500/10 focus-visible:bg-gray-500/10"
                >
                  <Avatar
                    heard={heard}
                    mxc={contact.avatarMxc}
                    name={contact.name}
                    userId={contact.userId}
                    size={40}
                  />
                  <span className="min-w-0 flex-1 truncate">{contact.name}</span>
                  {contact.isAgent && <AiTag testId="contact-agent" />}
                  {busyUserId === contact.userId && (
                    <span className="text-xs text-gray-600 dark:text-gray-400">Opening…</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {shown.length === 0 && (
            <p className="px-4 pb-4 text-sm text-gray-600 dark:text-gray-400">
              {contacts.length
                ? 'No connections match.'
                : 'No connections yet. Connect with people to message them.'}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
