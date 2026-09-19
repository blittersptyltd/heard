'use client'

import { useState, type FormEvent } from 'react'
import { createPost, type HeardClient } from '@heard/core'

export function PostComposer({
  heard,
  roomId,
  onPosted,
}: {
  heard: HeardClient
  roomId: string
  onPosted?: () => void
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    setBusy(true)
    setError(null)
    try {
      await createPost(heard.matrix, roomId, body)
      setText('')
      onPosted?.()
    } catch {
      setError('Could not post. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
      <textarea
        aria-label="Share something"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Share something with the people who follow you"
        rows={3}
        maxLength={4000}
        className="w-full resize-none bg-transparent text-base outline-none"
      />
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <div className="mt-2 flex justify-end">
        <button
          type="submit"
          disabled={busy || !text.trim()}
          className="h-10 rounded-full bg-gray-900 px-5 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          {busy ? 'Posting…' : 'Post'}
        </button>
      </div>
    </form>
  )
}
