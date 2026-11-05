'use client'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { HeardClient } from '@heard/core'
import { loadSession } from '@/lib/client/session'

export function LivenProfileChoice({
  heard,
  onLinkedChange,
}: {
  heard: Pick<HeardClient, 'userId'>
  onLinkedChange?: (linked: boolean) => void
}) {
  const [availability, setAvailability] = useState<'loading' | 'ready' | 'unavailable' | 'error'>(
    'loading',
  )
  const [checkAttempt, setCheckAttempt] = useState(0)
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
        if (!result.ok || !result.headers.get('content-type')?.includes('application/json'))
          throw new Error('Profile link check failed')
        const body = z
          .object({
            enabled: z.boolean(),
            active: z.object({ intentId: z.uuid() }).nullable().optional(),
          })
          .parse(await result.json())
        if (!controller.signal.aborted) {
          setAvailability(body.enabled ? 'ready' : 'unavailable')
          setActive(body.active?.intentId ?? null)
          onLinkedChange?.(Boolean(body.active?.intentId))
        }
      } catch {
        if (!controller.signal.aborted) setAvailability('error')
      }
    }
    void check()
    return () => controller.abort()
  }, [onLinkedChange, checkAttempt, heard.userId])
  async function start(mode: 'select' | 'create') {
    if (availability !== 'ready' || busy) return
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
      const body = z.object({ authorizationUrl: z.url() }).parse(await result.json())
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
  return (
    <section
      className="workspace-form mt-8 space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-700"
      aria-labelledby="liven-choice-heading"
    >
      <h2 id="liven-choice-heading" className="font-semibold">
        Your personal profile
      </h2>
      <p className="text-sm">
        Use a basic Heard profile, link your existing Liven profile, or create one for yourself. You
        will review your name and description and crop the featured image for your avatar before
        applying anything to Heard.
      </p>
      <p className="text-sm text-muted-foreground">
        Linking shares your approved profile details. It does not share your chats or give agents
        access to your personal context.
      </p>
      {availability === 'loading' ? (
        <p role="status" className="text-sm">
          Checking Liven availability…
        </p>
      ) : null}
      {availability === 'unavailable' ? (
        <p role="status" className="text-sm">
          Liven profile linking is not available yet. You can keep editing your Heard profile below.
        </p>
      ) : null}
      {availability === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm">
            Could not check Liven availability. Your Heard profile has not changed.
          </p>
          <button
            type="button"
            className="min-h-11 rounded-full border px-4 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => {
              setAvailability('loading')
              setCheckAttempt((attempt) => attempt + 1)
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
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
              className="min-h-11 rounded-full border px-4 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={busy}
              onClick={() => void unlink()}
            >
              Disconnect Liven
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          <a
            className="inline-flex min-h-11 items-center rounded-full border px-4"
            href="#heard-basic-profile"
          >
            Keep basic Heard profile
          </a>
          <button
            type="button"
            disabled={busy || availability !== 'ready'}
            className="min-h-11 rounded-full border px-4 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void start('select')}
          >
            Link existing Liven profile
          </button>
          <button
            type="button"
            disabled={busy || availability !== 'ready'}
            className="min-h-11 rounded-full border px-4 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void start('create')}
          >
            Create a Liven profile
          </button>
        </div>
      )}
      {busy ? <p role="status">Connecting to Liven…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </section>
  )
}
