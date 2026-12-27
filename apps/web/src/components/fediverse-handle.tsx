'use client'

import Link from 'next/link'
import { useState } from 'react'
import { fediverseHandle } from '@/lib/fediverse-handle'

export function FediverseHandle({ userId, visibility }: { userId: string; visibility?: boolean }) {
  const handle = fediverseHandle(userId)
  const [status, setStatus] = useState('')
  if (!handle) return null
  async function copy() {
    try {
      await navigator.clipboard.writeText(handle)
      setStatus('Copied')
    } catch {
      setStatus('Select the handle to copy it manually.')
    }
  }
  return (
    <div className="min-w-0 text-sm">
      {visibility !== undefined && <p className="mt-4 font-medium">Fediverse handle</p>}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2">
        <bdi
          dir="ltr"
          className="min-w-0 select-all [overflow-wrap:anywhere] text-muted-foreground"
        >
          {handle}
        </bdi>
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full px-2 underline hover:bg-gray-500/10 focus-visible:outline-offset-0"
          aria-label="Copy Fediverse handle"
          onClick={copy}
        >
          Copy
        </button>
        <span role="status" className="text-xs text-muted-foreground">
          {status}
        </span>
      </div>
      {visibility !== undefined && (
        <p className="text-xs text-muted-foreground">
          {visibility ? (
            'People on other servers can find you with this handle.'
          ) : (
            <>
              Turn on{' '}
              <Link className="underline" href="/settings">
                Public profile
              </Link>{' '}
              in Settings to be found on other servers.
            </>
          )}
        </p>
      )}
    </div>
  )
}
