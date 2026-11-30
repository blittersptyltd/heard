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
    const userId = heard.userId
    let current = true
    void isOperator(heard).then((value) => {
      if (current && heard.isStarted) setOperator({ userId, value })
    })
    return () => {
      current = false
    }
  }, [heard])
  return Boolean(heard?.isStarted && operator?.userId === heard.userId && operator.value)
}

/**
 * A padlock beside the heard logo that opens heard admin. Shown to operators only; the admin page
 * and its API check access on their own, so hiding this is convenience, not protection.
 */
export function OperationsLink({
  active = false,
  labelled = false,
  testId = 'operations-link',
}: {
  active?: boolean
  /** Show "Heard Operations" beside the padlock (the You panel) instead of the padlock alone. */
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
        <rect x="5" y="10" width="14" height="11" rx="2" />
        <path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3" />
      </svg>
      {labelled ? OPERATIONS_LABEL : null}
    </Link>
  )
}
