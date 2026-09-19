'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { watchRooms, type HeardClient } from '@heard/core'
import { ensureStarted } from './heard'

/** Resumes the session and hands back the client, or sends the person to /login. */
export function useHeard(): { heard: HeardClient | null; error: string | null } {
  const router = useRouter()
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    ensureStarted()
      .then((client) => {
        if (cancelled) return
        if (!client) router.replace('/login')
        else setHeard(client)
      })
      .catch(() => {
        if (!cancelled) setError('Could not connect. Try again shortly.')
      })
    return () => {
      cancelled = true
    }
  }, [router])
  return { heard, error }
}

/** Re-renders when the client's room list or memberships change. */
export function useRoomsVersion(heard: HeardClient | null): number {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (!heard) return
    return watchRooms(heard.matrix, () => setVersion((v) => v + 1))
  }, [heard])
  return version
}
