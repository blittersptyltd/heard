'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { isOperator } from '@/lib/client/operator-api'

export const OPERATIONS_LABEL = 'Heard Operations'

/** True once the server confirms this account is a heard operator; false until then. */
export function useIsOperator(heard: HeardClient | null): boolean {
  const [operator, setOperator] = useState<{ userId: string; value: boolean } | null>(null)
  useEffect(() => {
    if (!heard) return
    let current = true
    void isOperator(heard).then((value) => {
      if (current) setOperator({ userId: heard.userId, value })
    })
    return () => {
      current = false
    }
  }, [heard])
  return Boolean(heard && operator?.userId === heard.userId && operator.value)
}

/**
 * A cog beside the heard logo that opens heard admin. Shown to operators only; the admin page
 * and its API check access on their own, so hiding this is convenience, not protection.
 */
export function OperationsLink({
  active = false,
  labelled = false,
  testId = 'operations-link',
}: {
  active?: boolean
  /** Show "Heard Operations" beside the cog (the You panel) instead of the cog alone. */
  labelled?: boolean
  testId?: string
}) {
  return (
    <Link
      href="/operator"
      data-testid={testId}
      aria-label={labelled ? undefined : OPERATIONS_LABEL}
      title={labelled ? undefined : OPERATIONS_LABEL}
      aria-current={active ? 'page' : undefined}
      className={labelled ? 'you-panel-link flex items-center gap-2' : 'operations-link'}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
        <circle cx="12" cy="12" r="3" />
      </svg>
      {labelled ? OPERATIONS_LABEL : null}
    </Link>
  )
}
