'use client'
import type { HeardClient } from '@heard/core'
import { useServerLabels } from '@/lib/client/account-labels'
import { filterAs } from '@/lib/client/filter-as'
import { accountLabels, accountType, type AccountType } from '@/lib/account-type'
import { AiPersonaIcon } from './ai-persona-icon'

export function AccountBadge({
  heard,
  author,
  kind,
  compact = false,
}: {
  heard?: HeardClient | null
  author: string
  kind?: AccountType
  compact?: boolean
}) {
  const server = useServerLabels(heard).get(author)
  const personal = heard && author !== heard.userId ? filterAs(heard, author) : 'default'
  const type = server ?? (personal !== 'default' ? personal : accountType(author, kind))
  if (!type) return null
  const label =
    accountLabels[type] +
    (server ? ' · Server label' : personal !== 'default' ? ' · Your label' : '')
  return (
    <span
      title={label}
      role="img"
      aria-label={label}
      className={`inline-flex shrink-0 items-center gap-1 align-middle text-xs font-medium ${compact ? '' : 'rounded-md bg-current/5 px-1.5 py-0.5'} ${type === 'ai' ? 'text-violet-700 dark:text-violet-300' : 'text-muted-foreground'}`}
    >
      {type === 'ai' ? (
        <AiPersonaIcon className="h-4 w-4" />
      ) : (
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {type === 'automated' ? (
            <>
              <path d="M10 2h4l.6 2.5 1.2.5L18 3.7 20.3 6 19 8.2l.5 1.2L22 10v4l-2.5.6-.5 1.2 1.3 2.2-2.3 2.3-2.2-1.3-1.2.5L14 22h-4l-.6-2.5-1.2-.5L6 20.3 3.7 18 5 15.8l-.5-1.2L2 14v-4l2.5-.6.5-1.2L3.7 6 6 3.7 8.2 5l1.2-.5Z" />
              <circle cx="12" cy="12" r="3.3" />
            </>
          ) : type === 'organisation' ? (
            <path d="M3 21h18M5 21V3h11v18m0-13h4v13M9 7h3m-3 4h3m-3 4h3" />
          ) : (
            <>
              <circle cx="9" cy="8" r="4" />
              <path d="M2 21v-2a6 5 0 0 1 6-5h2a6 5 0 0 1 6 5v2M16 4a4 4 0 0 1 0 8m2 3q4 1 4 6" />
            </>
          )}
        </svg>
      )}
      {!compact && label}
    </span>
  )
}
