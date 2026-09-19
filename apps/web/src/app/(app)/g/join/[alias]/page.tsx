'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { groupAlias, joinGroupByLink, type JoinByLinkResult } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'

export default function JoinGroupPage() {
  const params = useParams<{ alias: string }>()
  const router = useRouter()
  const { heard, error } = useHeard()
  const version = useRoomsVersion(heard)
  const [result, setResult] = useState<JoinByLinkResult | null>(null)

  useEffect(() => {
    if (!heard || result) return
    let cancelled = false
    joinGroupByLink(heard.matrix, groupAlias(heard.matrix, decodeURIComponent(params.alias)))
      .then((r) => {
        if (cancelled) return
        setResult(r)
        if (r.status === 'joined' || r.status === 'already')
          router.replace(`/g/${encodeURIComponent(r.roomId)}`)
      })
      .catch(() => {
        if (!cancelled) setResult({ status: 'invalid' })
      })
    return () => {
      cancelled = true
    }
  }, [heard, params.alias, router, result])

  // When an admin accepts, the invite arrives: join it and go in.
  useEffect(() => {
    if (!heard || result?.status !== 'requested') return
    const room = heard.matrix.getRoom(result.roomId)
    if (room?.getMyMembership() === 'invite') {
      heard.matrix
        .joinRoom(result.roomId)
        .then(() => router.replace(`/g/${encodeURIComponent(result.roomId)}`))
        .catch(() => undefined)
    }
  }, [heard, result, router, version])

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6 lg:p-8">
      <h1 className="text-2xl font-semibold tracking-tight">Join group</h1>
      <p data-testid="join-status" className="mt-4 text-gray-600 dark:text-gray-300">
        {error ??
          (result === null
            ? 'One moment…'
            : result.status === 'invalid'
              ? 'This link is no longer valid. Ask for a new one.'
              : result.status === 'requested'
                ? 'Request sent. An admin will let you in.'
                : result.status === 'refused'
                  ? 'You cannot join this group.'
                  : 'Joining…')}
      </p>
      <Link href="/home" className="mt-8 text-sm underline">
        Home
      </Link>
    </main>
  )
}
