'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { HeardClient } from '@heard/core'
import { ensureStarted } from '@/lib/client/heard'
import { clearSession, loadSession, subscribeSession } from '@/lib/client/session'
import { hasChosenName, loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { AppHeader } from '@/components/app-header'

export default function HomePage() {
  const router = useRouter()
  // undefined = not read yet (server render / hydration), null = read and absent.
  const session = useSyncExternalStore(subscribeSession, loadSession, () => undefined)
  const [heard, setHeard] = useState<HeardClient | null>(null)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  const [state, setState] = useState<'starting' | 'ready' | 'failed'>('starting')

  useEffect(() => {
    if (session === null) {
      router.replace('/login')
      return
    }
    if (!session) return
    let cancelled = false
    ensureStarted()
      .then(async (client) => {
        if (cancelled) return
        if (!client) {
          router.replace('/login')
          return
        }
        const own = await loadOwnProfile(client)
        if (cancelled) return
        if (!hasChosenName(own)) {
          router.replace('/welcome')
          return
        }
        // A named account always has a profile room; create it if something interrupted first run.
        if (!client.profileRoomId) await client.ensureProfileRoom(own.displayName ?? undefined)
        if (cancelled) return
        setHeard(client)
        setProfile(own)
        setState('ready')
      })
      .catch(() => {
        if (!cancelled) setState('failed')
      })
    return () => {
      cancelled = true
    }
  }, [session, router])

  if (!session) return null

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col p-6 lg:p-8">
      <AppHeader heard={heard} profile={profile} />
      <p className="mt-6 text-gray-600 dark:text-gray-300">
        Signed in as{' '}
        <span data-testid="user-id" className="font-mono text-gray-900 dark:text-gray-100">
          {session.userId}
        </span>
      </p>
      <p data-testid="sync-state" className="mt-1 text-sm text-gray-500 dark:text-gray-400">
        {state === 'ready' ? 'Connected' : state === 'failed' ? 'Could not connect' : 'Connecting…'}
      </p>
      <p className="mt-6 text-sm text-gray-500 dark:text-gray-400">
        Your feed arrives with the next tasks.
      </p>
      <button
        type="button"
        onClick={async () => {
          const client = await ensureStarted().catch(() => null)
          await client?.logout()
          clearSession()
          router.replace('/login')
        }}
        className="mt-8 h-12 w-full rounded-lg border border-gray-300 text-base dark:border-gray-700"
      >
        Sign out
      </button>
    </main>
  )
}
