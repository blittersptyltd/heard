'use client'

import Link from 'next/link'

export function SessionConnectionError({
  message,
  showSettings = false,
}: {
  message: string
  showSettings?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <p role="alert" className="w-full text-sm">
        {message}
      </p>
      <button className="settings-button" onClick={() => window.location.reload()}>
        Retry
      </button>
      {showSettings && (
        <Link className="inline-flex min-h-11 items-center underline" href="/settings">
          Account settings
        </Link>
      )}
    </div>
  )
}
