'use client'

import Link, { useLinkStatus } from 'next/link'
import type { ReactNode } from 'react'

function OpeningHerd() {
  const { pending } = useLinkStatus()
  return pending ? (
    <span role="status" className="ml-2 inline-flex items-center gap-1.5 align-middle text-xs">
      <span aria-hidden="true" className="spinner !size-3.5 !border-2" />
      Opening community…
    </span>
  ) : null
}

export function HerdPageLink({
  roomId,
  children,
  className,
  testId,
}: {
  roomId: string
  children: ReactNode
  className: string
  testId: string
}) {
  return (
    <Link href={`/g/${encodeURIComponent(roomId)}`} data-testid={testId} className={className}>
      {children}
      <OpeningHerd />
    </Link>
  )
}
