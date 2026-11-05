'use client'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'
import { loadSession } from '@/lib/client/session'

export function LivenProfileChoice({
  heard,
  onLinkedChange,
}: {
  heard: HeardClient
  onLinkedChange?: (linked: boolean) => void
}) {
  const [available, setAvailable] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    async function check() {
      try {
        const result = await fetch('/api/liven/profile-link', {
          signal: controller.signal,
          headers: { Authorization: `Bearer ${loadSession()?.accessToken ?? ''}` },
          cache: 'no-store',
        })
        if (result.ok && result.headers.get('content-type')?.includes('application/json')) {
          const body = await result.json()
          if (!controller.signal.aborted) {
            setAvailable(body.enabled === true)
            setActive(typeof body.active?.intentId === 'string' ? body.active.intentId : null)
            onLinkedChange?.(typeof body.active?.intentId === 'string')
          }
        }
      } catch {
        /* Existing basic profile remains available. */
      }
    }
    void check()
    return () => controller.abort()
  }, [onLinkedChange])
  async function start(mode: 'select' | 'create') {
    setBusy(true)
    setError(null)
    try {
      const token = loadSession()?.accessToken
      if (!token) throw new Error('Sign in again')
      const result = await fetch('/api/liven/profile-link', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: heard.userId, mode }),
      })
      if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
        throw new Error('Connection failed')
      const body = await result.json()
      const destination = new URL(body.authorizationUrl)
      if (destination.protocol !== 'https:') throw new Error('Invalid connection')
      window.location.href = destination.href
    } catch {
      setError('Could not connect to Liven. Your Heard profile has not changed.')
      setBusy(false)
    }
  }
  async function unlink() {
    setBusy(true)
    setError(null)
    try {
      const result = await fetch(
        `/api/liven/profile-link/preview?intent=${encodeURIComponent(active ?? '')}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${loadSession()?.accessToken ?? ''}` },
        },
      )
      if (!result.ok) throw new Error('Unable to disconnect')
      setActive(null)
      onLinkedChange?.(false)
    } catch {
      setError('Could not disconnect Liven. Please try again.')
    } finally {
      setBusy(false)
    }
  }
  if (!available) return null
  return (
    <section
      className="workspace-form mt-8 space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-700"
      aria-labelledby="liven-choice-heading"
    >
      <h2 id="liven-choice-heading" className="font-semibold">
        Your profile, with Liven
      </h2>
      <p className="text-sm">
        Keep your Heard profile below, or use an approved Liven name, description and featured
        image. You will preview everything before applying it.
      </p>
      {active ? (
        <div className="space-y-3">
          <p>
            Your profile is linked to Liven. Disconnect to edit these details directly in Heard.
            Disconnecting keeps your current profile.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              className="inline-flex min-h-11 items-center rounded-full border px-4"
              href={`/settings/profile/liven?intent=${encodeURIComponent(active)}`}
            >
              Check for updates
            </a>
            <button
              type="button"
              className="min-h-11 rounded-full border px-4"
              disabled={busy}
              onClick={() => void unlink()}
            >
              Disconnect Liven
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={busy}
            className="min-h-11 rounded-full border px-4"
            onClick={() => void start('select')}
          >
            Link existing Liven profile
          </button>
          <button
            type="button"
            disabled={busy}
            className="min-h-11 rounded-full border px-4"
            onClick={() => void start('create')}
          >
            Create in Liven
          </button>
        </div>
      )}
      {busy ? <p role="status">Connecting to Liven…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  )
}
