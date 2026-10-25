'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  UploadTooLargeError,
  loadOlder,
  roomMessages,
  sendImage,
  sendVideo,
  mediaUploadLimit,
  watchRoom,
  type HeardClient,
  type HeardMessage,
  type Attachment,
} from '@heard/core'
import { AttachmentVideo } from '@/components/attachment-video'
import { prepareVideo, VideoInputError, isVideoFile } from '@/lib/client/videos'
import { prepareImage } from '@/lib/client/images'
import { AttachmentImage } from '@/components/attachment-image'
import { PhotoViewer } from '@/components/post-images'
import { PhotoPicker } from '@/components/photo-picker'
import { AgentBadge } from '@/components/agent-badge'

/** Message list plus composer for any encrypted room. DMs and groups share it. */
export function RoomChat({ heard, roomId }: { heard: HeardClient; roomId: string }) {
  const [messages, setMessages] = useState<HeardMessage[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState<Attachment | null>(null)
  const bottom = useRef<HTMLDivElement>(null)
  const me = heard.userId
  const room = heard.matrix.getRoom(roomId)

  useEffect(() => {
    const target = heard.matrix.getRoom(roomId)
    if (!target) return
    const refresh = (): void => setMessages(roomMessages(target))
    refresh()
    const stop = watchRoom(heard.matrix, roomId, refresh)
    // Joining a room does not backfill its history; fetch what was said before we arrived.
    loadOlder(heard.matrix, target, 50)
      .then(refresh)
      .catch(() => undefined)
    return stop
  }, [heard, roomId])

  useEffect(() => {
    const event = new URLSearchParams(window.location.search).get('event')
    const target = event ? document.getElementById(`message-${event}`) : null
    if (target) {
      target.scrollIntoView({ block: 'center' })
      target.focus({ preventScroll: true })
    } else bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    setSending(true)
    setError(null)
    try {
      await heard.sendText(roomId, body)
      setText('')
    } catch {
      setError('Could not send. Try again.')
    } finally {
      setSending(false)
    }
  }

  async function sendPhotos(files: File[]): Promise<void> {
    setSending(true)
    setError(null)
    try {
      for (const file of files) {
        if (isVideoFile(file))
          await sendVideo(
            heard.matrix,
            roomId,
            await prepareVideo(file, await mediaUploadLimit(heard.matrix)),
            file.name || 'Video',
          )
        else await sendImage(heard.matrix, roomId, await prepareImage(file), file.name || 'Photo')
      }
    } catch (err) {
      setError(
        err instanceof UploadTooLargeError
          ? `That file is too big. The limit is ${Math.round(err.limit / 1024 / 1024)} MB.`
          : err instanceof VideoInputError
            ? err.message
            : 'Could not send the file.',
      )
    } finally {
      setSending(false)
    }
  }

  const showSender = (room?.getJoinedMemberCount() ?? 0) > 2

  return (
    <>
      <ol data-testid="messages" className="flex flex-1 flex-col justify-end gap-2 py-4">
        {messages.map((m) => (
          <li
            key={m.eventId}
            id={`message-${m.eventId}`}
            tabIndex={-1}
            data-sender={m.sender === me ? 'me' : 'them'}
            className={`max-w-[80%] rounded-2xl px-4 py-2 text-base ${
              m.sender === me
                ? 'self-end bg-gray-900 text-white dark:bg-white dark:text-gray-900'
                : 'self-start bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100'
            }`}
          >
            {showSender && m.sender !== me ? (
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {room?.getMember(m.sender)?.name ?? m.sender}{' '}
                <AgentBadge heard={heard} roomId={roomId} userId={m.sender} />
              </span>
            ) : null}
            {m.video ? (
              <div className="w-72 max-w-full">
                <AttachmentVideo heard={heard} attachment={m.video} />
              </div>
            ) : m.image ? (
              <button
                type="button"
                aria-label={`Enlarge photo: ${m.body || 'Photo'}`}
                className="block max-w-xs cursor-zoom-in"
                onClick={() => setZoomed(m.image!)}
              >
                <AttachmentImage heard={heard} attachment={m.image} alt={m.body} />
              </button>
            ) : (
              m.body
            )}
          </li>
        ))}
        <div ref={bottom} />
      </ol>
      {zoomed &&
        createPortal(
          <PhotoViewer heard={heard} image={zoomed} onClose={() => setZoomed(null)} />,
          document.body,
        )}
      {error ? (
        <p data-testid="chat-error" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}
      <form
        onSubmit={send}
        className="sticky bottom-0 flex items-center gap-2 bg-white pt-2 pb-[env(safe-area-inset-bottom)] dark:bg-gray-950"
      >
        <PhotoPicker
          id={`chat-photo-${roomId}`}
          testId="chat-photo-input"
          video
          multiple
          disabled={sending}
          onPick={sendPhotos}
        />
        <input
          aria-label="Message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message"
          autoComplete="off"
          className="h-12 min-w-0 flex-1 rounded-full border border-gray-300 bg-white px-4 text-base dark:border-gray-700 dark:bg-gray-900"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="h-12 rounded-full bg-gray-900 px-5 text-base font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
        >
          Send
        </button>
      </form>
    </>
  )
}
