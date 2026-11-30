'use client'
import { useEffect, useState } from 'react'
import type { HeardClient } from '@heard/core'

export function NativeRepost({
  heard,
  objectUrl,
  count,
}: {
  heard: HeardClient
  objectUrl: string
  count: number
}) {
  const parts = new URL(objectUrl).pathname.split('/')
  const target = decodeURIComponent(parts[2]!)
  const event = decodeURIComponent(parts.at(-1)!)
  const [active, setActive] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      const res = await fetch('/api/activitypub/reposts?event=' + encodeURIComponent(event), {
        headers: { Authorization: 'Bearer ' + heard.matrix.getAccessToken() },
        signal: controller.signal,
      })
      if (!res.ok) throw Error()
      const state = await res.json()
      if (!controller.signal.aborted) {
        setActive(state.active)
        setMessage('')
      }
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setMessage('Could not load repost.')
    })
    return () => controller.abort()
  }, [heard, event, retry])
  async function toggle() {
    if (active === null) {
      setRetry(retry + 1)
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const res = await fetch('/api/activitypub/reposts', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ target, event, active: !active }),
      })
      if (!res.ok) {
        setMessage(
          res.status === 403
            ? 'A public profile is required to repost to your followers.'
            : 'Could not update repost. Try again.',
        )
        return
      }
      setActive(!active)
      window.dispatchEvent(new CustomEvent('heard:federated-discussion-updated', { detail: event }))
      window.dispatchEvent(new Event('heard:reposts-updated'))
    } catch {
      setMessage('Could not confirm repost. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={busy || (active === null && !message)}
        aria-pressed={active === true}
        aria-label={active ? 'Undo repost' : 'Repost'}
        title={active ? 'Undo repost' : 'Repost to your public profile'}
        onClick={toggle}
        className="pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1 text-sm"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="size-4"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m2 8 4-4 4 4M6 5v10a3 3 0 0 0 3 3h3m10-2-4 4-4-4m4 3V9a3 3 0 0 0-3-3h-3" />
        </svg>
        <span>{count}</span>
      </button>
      {message && <span role="status">{message}</span>}
    </>
  )
}
