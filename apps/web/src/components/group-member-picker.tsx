'use client'

import { MAX_AGENTS_PER_GROUP, type HeardClient } from '@heard/core'
import { agentCapReached, filterContacts, type Contact } from '@/lib/client/group-chat'
import { AiTag } from './ai-tag'
import { Avatar } from './person'

/**
 * Step 1 of a new group chat: search connections and tick the people to add. Picked people show as
 * removable chips with a count. At the AI agent cap the remaining agents are disabled and a note
 * says why; people are never capped.
 */
export function GroupMemberPicker({
  heard,
  contacts,
  selected,
  onToggle,
  query,
  onQuery,
  searchId,
}: {
  heard: HeardClient | null
  contacts: Contact[]
  selected: ReadonlySet<string>
  onToggle: (userId: string) => void
  query: string
  onQuery: (query: string) => void
  searchId: string
}) {
  const shown = filterContacts(contacts, query)
  const picked = contacts.filter((c) => selected.has(c.userId))
  const atCap = agentCapReached(contacts, selected)
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <input
        id={searchId}
        type="search"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        placeholder="Search connections"
        aria-label="Search connections"
        autoComplete="off"
        className="h-11 w-full shrink-0 rounded-full border border-gray-300 bg-transparent px-4 text-base dark:border-gray-700"
      />
      <div className="shrink-0">
        <p
          data-testid="group-selected-count"
          aria-live="polite"
          className="text-sm text-gray-600 dark:text-gray-400"
        >
          {picked.length === 0
            ? 'Choose at least one person.'
            : `${picked.length} ${picked.length === 1 ? 'person' : 'people'} selected`}
        </p>
        {picked.length > 0 && (
          <ul aria-label="Selected" className="mt-2 flex flex-wrap gap-2">
            {picked.map((contact) => (
              <li key={contact.userId}>
                <button
                  type="button"
                  onClick={() => onToggle(contact.userId)}
                  className="inline-flex min-h-11 items-center gap-2 rounded-full border border-gray-300 py-1 pr-3 pl-1 text-sm hover:bg-gray-500/10 dark:border-gray-700"
                >
                  <Avatar
                    heard={heard}
                    mxc={contact.avatarMxc}
                    name={contact.name}
                    userId={contact.userId}
                    size={28}
                  />
                  <span className="max-w-32 truncate">
                    <span className="sr-only">Remove </span>
                    {contact.name}
                  </span>
                  <svg
                    aria-hidden="true"
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                  >
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
        {atCap && (
          <p
            role="status"
            data-testid="group-agent-cap"
            className="mt-2 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-900 dark:bg-violet-950 dark:text-violet-100"
          >
            A group chat can have up to {MAX_AGENTS_PER_GROUP} AI agents. Remove one to add another.
          </p>
        )}
      </div>
      <ul
        aria-label="Connections"
        data-testid="group-member-options"
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {shown.map((contact) => {
          const checked = selected.has(contact.userId)
          const disabled = !checked && contact.isAgent && atCap
          return (
            <li key={contact.userId}>
              <label
                className={`flex min-h-14 items-center gap-3 rounded-xl px-2 ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-gray-500/10'}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onToggle(contact.userId)}
                  className="h-5 w-5 shrink-0 accent-indigo-600"
                />
                <Avatar
                  heard={heard}
                  mxc={contact.avatarMxc}
                  name={contact.name}
                  userId={contact.userId}
                  size={40}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{contact.name}</span>
                  {contact.handle && (
                    <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
                      {contact.handle}
                    </span>
                  )}
                </span>
                {contact.isAgent && <AiTag testId="contact-agent" />}
              </label>
            </li>
          )
        })}
      </ul>
      {shown.length === 0 && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          {contacts.length
            ? 'No connections match.'
            : 'No connections yet. Connect with people to add them to a group chat.'}
        </p>
      )}
    </div>
  )
}
