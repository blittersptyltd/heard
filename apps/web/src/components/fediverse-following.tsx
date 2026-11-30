'use client'
import type { HeardClient } from '@heard/core'
import { useCallback, useEffect, useState } from 'react'

type Contact = { id: string; handle: string; state: string }
interface RemotePost {
  photos: { src: string; alt: string }[]
  activity_id: string
  author: string
  href: string
  body: string
  published: string
}
export function useFediverseFollowing(heard: HeardClient | null) {
  const [result, setResult] = useState<{
    identity: HeardClient
    following: Contact[]
    posts: RemotePost[]
  }>()
  useEffect(() => {
    if (!heard) return
    const identity = heard
    const controller = new AbortController()
    let version = 0
    async function load() {
      const seq = ++version
      const res = await fetch('/api/activitypub/subscriptions', {
        headers: { Authorization: 'Bearer ' + identity.matrix.getAccessToken() },
        signal: controller.signal,
      })
      if (!res.ok) return
      const data = await res.json()
      if (!controller.signal.aborted && seq === version) setResult({ ...data, identity })
    }
    const refresh = () => void load().catch(() => {})
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('heard:subscriptions', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      clearInterval(timer)
      window.removeEventListener('heard:subscriptions', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [heard])
  return result?.identity === heard ? result : undefined
}

export function FediverseFollowing({ heard }: { heard: HeardClient }) {
  const result = useFediverseFollowing(heard)
  const [handle, setHandle] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const change = useCallback(
    async (id?: string) => {
      setBusy(true)
      setMessage('')
      try {
        const res = await fetch(
          '/api/activitypub/subscriptions' + (id ? '?id=' + encodeURIComponent(id) : ''),
          {
            method: id ? 'DELETE' : 'POST',
            headers: {
              Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
              'Content-Type': 'application/json',
            },
            body: id ? undefined : JSON.stringify({ handle: handle.trim() }),
          },
        )
        if (!res.ok) {
          setMessage(
            res.status === 403
              ? 'Enable your public Heard profile to follow another server.'
              : res.status === 400
                ? 'Check the account handle and server name.'
                : 'Could not update following. Try again.',
          )
          return
        }
        setHandle('')
        setMessage(id ? 'Unfollowed.' : 'Follow requested.')
        window.dispatchEvent(new Event('heard:subscriptions'))
      } catch {
        setMessage('Could not connect. Try again.')
      } finally {
        setBusy(false)
      }
    },
    [heard, handle],
  )
  return (
    <details className="my-2 text-sm">
      <summary className="cursor-pointer py-2">Follow a Fediverse account</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void change()
        }}
      >
        <label className="block">
          Account handle
          <input
            className="block w-full rounded-lg border p-2"
            placeholder="@name@server"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            required
          />
        </label>
        <button className="min-h-11 underline" disabled={busy || !handle.trim()}>
          Follow
        </button>
      </form>
      <p role="status">{message}</p>
      {result?.following.map((f) => (
        <div className="flex flex-wrap items-center justify-between gap-2" key={f.id}>
          <span>
            @{f.handle}
            {f.state !== 'accepted' ? ' · Requested' : ''}
          </span>
          <button className="min-h-11 underline" disabled={busy} onClick={() => void change(f.id)}>
            Unfollow
          </button>
        </div>
      ))}
    </details>
  )
}
