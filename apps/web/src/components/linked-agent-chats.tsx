'use client'
import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  agentIdentityLinks,
  managedSocialIdentities,
  privateAgentChats,
  type HeardClient,
} from '@heard/core'

/** Owner-local navigation only: never changes a room's role or its task permissions. */
export function LinkedAgentChats({ heard, userId }: { heard: HeardClient; userId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const link = agentIdentityLinks(heard.matrix).find(
    (link) => link.directUserId === userId || link.socialUserId === userId,
  )
  if (!link) return null
  const direct = privateAgentChats(heard.matrix).find((chat) => chat.userId === link.directUserId)
  if (!direct) return null
  const socialAvailable = managedSocialIdentities(heard.matrix).some(
    (persona) => persona.userId === link.socialUserId,
  )
  return (
    <section aria-label="Linked identity" className="mt-4 space-y-2 text-sm">
      <h3 className="font-semibold">Linked identity</h3>
      <p className="text-muted-foreground">
        Same agent, separate conversations. Switching does not copy messages or grant permissions.
      </p>
      {userId === link.socialUserId ? (
        <Link
          className="inline-flex min-h-11 items-center rounded-full border px-4"
          href={`/messages/${encodeURIComponent(direct.room.roomId)}`}
        >
          Open Direct Chat
        </Link>
      ) : (
        <button
          disabled={busy || !socialAvailable}
          className="min-h-11 rounded-full border px-4 disabled:opacity-50"
          onClick={async () => {
            setBusy(true)
            setError('')
            try {
              const room =
                heard.findDm(link.socialUserId)?.roomId ?? (await heard.ensureDm(link.socialUserId))
              router.push(`/messages/${encodeURIComponent(room)}`)
            } catch {
              setError('Could not open Social Chat. Your Direct Chat is unchanged.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? 'Opening…' : 'Open Social Chat'}
        </button>
      )}
      <Link
        className="ml-2 inline-flex min-h-11 items-center underline"
        href={`/u/${encodeURIComponent(link.socialUserId.slice(1).split(':')[0]!)}`}
      >
        Public profile
      </Link>
      {!socialAvailable && (
        <p>The public persona is not currently available among your managed identities.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
