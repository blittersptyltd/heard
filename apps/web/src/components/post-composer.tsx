'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  MAX_POST_LENGTH,
  postTextSchema,
  UploadTooLargeError,
  createPost,
  uploadAttachment,
  type HeardClient,
} from '@heard/core'
import { prepareImage } from '@/lib/client/images'
import { PhotoPicker } from '@/components/photo-picker'

export interface Audience {
  label: string
  roomId: string
}

/**
 * Composer for posts. With one audience it posts there; with several (connections
 * and everyone) the person picks per post. Public posts are never encrypted.
 */
export function PostComposer({
  heard,
  audiences,
  onPosted,
}: {
  heard: HeardClient
  audiences: Audience[]
  onPosted?: () => void
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    const el = editor.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(320, Math.max(80, el.scrollHeight))}px`
  }, [text])
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [audience, setAudience] = useState(0)
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])
  const target = audiences[Math.min(audience, audiences.length - 1)]

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault()
    const parsed = postTextSchema.safeParse(text)
    if (!parsed.success) {
      setError('Posts can contain up to 25,000 characters.')
      return
    }
    const body = parsed.data
    if ((!body && files.length === 0) || !target) return
    setError(null)
    try {
      const room = heard.matrix.getRoom(target.roomId)
      if (!room) throw new Error('no room')
      const images = []
      for (const [i, file] of files.entries()) {
        setBusy(`Uploading photo ${i + 1} of ${files.length}…`)
        images.push(await uploadAttachment(heard.matrix, room, await prepareImage(file)))
      }
      setBusy('Posting…')
      await createPost(heard.matrix, target.roomId, body, images)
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

  if (!target) return null

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 p-3 dark:border-gray-800">
      <textarea
        ref={editor}
        aria-label="Share something"
        disabled={busy !== null}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Share something"
        rows={3}
        maxLength={MAX_POST_LENGTH}
        className="w-full resize-none bg-transparent text-base outline-none"
      />
      {text.length >= MAX_POST_LENGTH - 2500 && (
        <p className="text-right text-xs text-gray-500" role="status">
          {text.length.toLocaleString('en-US')} / 25,000 characters
        </p>
      )}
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
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <PhotoPicker
          id={`post-photo-${target.roomId}`}
          testId="post-photo-input"
          multiple
          disabled={busy !== null}
          onPick={(picked) => setFiles((f) => [...f, ...picked].slice(0, 6))}
        />
        {audiences.length > 1 ? (
          <select
            aria-label="Who can see this"
            data-testid="audience"
            value={audience}
            onChange={(e) => setAudience(Number(e.target.value))}
            className="h-10 rounded-full border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900"
          >
            {audiences.map((a, i) => (
              <option key={a.roomId} value={i}>
                {a.label}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="submit"
          disabled={busy !== null || (!text.trim() && files.length === 0)}
          className="ml-auto h-10 rounded-full bg-gray-900 px-5 text-sm font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          {busy ?? 'Post'}
        </button>
      </div>
    </form>
  )
}
