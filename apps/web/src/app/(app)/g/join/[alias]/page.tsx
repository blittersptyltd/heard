'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { groupAlias, joinGroupById, joinGroupByLink, type JoinByLinkResult } from '@heard/core'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { requireGroupRules } from '@/lib/client/group-rules'
import { GroupRulesPanel } from '@/components/group-rules'

export default function JoinGroupPage() {
  const params = useParams<{ alias: string }>()
  const router = useRouter()
  const { heard, error } = useHeard()
  const version = useRoomsVersion(heard)
  const [roomId, setRoomId] = useState<string | null>(null)
  const [ready, setReady] = useState(false)
  const [failure, setFailure] = useState('')
  const [result, setResult] = useState<JoinByLinkResult | null>(null)
  useEffect(() => {
    if (!heard) return
    let active = true
    async function resolve() {
      try {
        if (decodeURIComponent(params.alias).startsWith('!')) {
          if (active) setRoomId(decodeURIComponent(params.alias))
          return
        }
        const resolved = await heard!.matrix.getRoomIdForAlias(
          groupAlias(heard!.matrix, decodeURIComponent(params.alias)),
        )
        if (active) setRoomId(resolved.room_id)
      } catch {
        if (active) setResult({ status: 'invalid' })
      }
    }
    void resolve()
    return () => {
      active = false
    }
  }, [heard, params.alias])
  useEffect(() => {
    if (!heard || !roomId || !ready || result) return
    let active = true
    async function join() {
      try {
        await requireGroupRules(heard!, roomId!)
        const next = decodeURIComponent(params.alias).startsWith('!')
          ? await joinGroupById(heard!.matrix, roomId!)
          : await joinGroupByLink(
              heard!.matrix,
              groupAlias(heard!.matrix, decodeURIComponent(params.alias)),
            )
        if (!active) return
        setResult(next)
        if (next.status === 'joined' || next.status === 'already')
          router.replace(`/g/${encodeURIComponent(next.roomId)}`)
      } catch (e) {
        if (active) setFailure(e instanceof Error ? e.message : 'Could not join community.')
      }
    }
    void join()
    return () => {
      active = false
    }
  }, [heard, roomId, ready, params.alias, result, router])
  useEffect(() => {
    if (!heard || result?.status !== 'requested') return
    if (heard.matrix.getRoom(result.roomId)?.getMyMembership() === 'invite') {
      // The group page checks the latest rules before accepting the invitation.
      router.replace(`/g/${encodeURIComponent(result.roomId)}`)
    }
  }, [heard, result, router, version])
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-6 lg:p-8">
      <h1 className="text-2xl font-semibold">Join community</h1>
      {heard && roomId && <GroupRulesPanel heard={heard} roomId={roomId} onReady={setReady} />}
      <p data-testid="join-status" className="mt-4">
        {error ||
          failure ||
          (result?.status === 'invalid'
            ? 'This link is no longer valid. Ask for a new one.'
            : result?.status === 'requested'
              ? 'Request sent. An admin will let you in.'
              : result?.status === 'refused'
                ? 'You cannot join this community.'
                : !ready
                  ? 'Read and accept any community rules to continue.'
                  : 'Joining…')}
      </p>
      <Link href="/home" className="mt-8 underline">
        Not now — return home
      </Link>
    </main>
  )
}
