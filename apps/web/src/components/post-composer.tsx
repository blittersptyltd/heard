'use client'

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { UploadTooLargeError, createPost, uploadAttachment, type HeardClient } from '@heard/core'
import { prepareImage } from '@/lib/client/images'
import { PhotoPicker } from '@/components/photo-picker'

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
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body && files.length === 0) return
    setError(null)
    try {
      const room = heard.matrix.getRoom(roomId)
      if (!room) throw new Error('no room')
      const images = []
      for (const [i, file] of files.entries()) {
        setBusy(`Uploading photo ${i + 1} of ${files.length}…`)
        images.push(await uploadAttachment(heard.matrix, room, await prepareImage(file)))
      }
      setBusy('Posting…')
      await createPost(heard.matrix, roomId, body, images)
      setText('')
      setFiles([])
      onPosted?.()
    } catch (err) {
      setError(
        err instanceof UploadTooLargeError
          ? `That photo is too big. The limit is ${Math.round(err.limit / 1024 / 1024)} MB.`
          : 'Could not post. Try again.',
      )
    } finally {
      setBusy(null)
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
      {previews.length ? (
        <div className="mt-2 flex gap-2 overflow-x-auto" data-testid="composer-previews">
          {previews.map((src, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- local preview
            <img
              key={src}
              src={src}
              alt=""
              className="h-20 w-20 shrink-0 rounded object-cover"
              onClick={() => setFiles((f) => f.filter((_, j) => j !== i))}
            />
          ))}
        </div>
      ) : null}
      {error ? (
        <p data-testid="composer-error" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex items-center justify-between">
        <PhotoPicker
          id={`post-photo-${roomId}`}
          testId="post-photo-input"
          multiple
          disabled={busy !== null}
          onPick={(picked) => setFiles((f) => [...f, ...picked].slice(0, 6))}
        />
        <button
          type="submit"
          disabled={busy !== null || (!text.trim() && files.length === 0)}
          className="h-10 rounded-full bg-gray-900 px-5 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          {busy ?? 'Post'}
        </button>
      </div>
    </form>
  )
}
