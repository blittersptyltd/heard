'use client'

import { useState } from 'react'
import { stopPrivateAgentFeedSharing, type HeardClient } from '@heard/core'

export function PrivateAgentSharing({ heard, userId }: { heard: HeardClient; userId: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="mt-2 text-sm">
      <p>Private posts are also shared with this agent.</p>
      <button
        disabled={busy}
        className="min-h-11 underline"
        onClick={async () => {
          if (
            !window.confirm(
              'Stop sharing your private posts with this agent? Its private chat will stay connected.',
            )
          )
            return
          setBusy(true)
          setError('')
          try {
            await stopPrivateAgentFeedSharing(heard.matrix, userId)
          } catch {
            setError('Could not remove feed access. Please try again.')
          } finally {
            setBusy(false)
          }
        }}
      >
        {busy ? 'Removing access…' : 'Remove feed access'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
