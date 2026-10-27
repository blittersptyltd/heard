'use client'

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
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

type DmMessageStatus = 'sent' | 'received' | 'read'
type DmStatusClient = Pick<HeardClient, 'dmDeliveryStatus'>

export function latestOutgoingMessageId(messages: HeardMessage[], userId: string): string | null {
  return messages.findLast((message) => message.sender === userId)?.eventId ?? null
}

export function dmMessageStatus(
  heard: DmStatusClient,
  roomId: string,
  eventId: string,
): DmMessageStatus {
  return heard.dmDeliveryStatus(roomId, eventId)
}

export function messageTime(ts: number): string {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ts)
}

export function exactMessageTime(ts: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  }).format(ts)
}

/** Message list plus composer for any encrypted room. DMs and groups share it. */
export function RoomChat({
  heard,
  roomId,
  partnerId,
  partnerName,
}: {
  heard: HeardClient
  roomId: string
  partnerId?: string
  partnerName?: string
}) {
  const [messages, setMessages] = useState<HeardMessage[]>([])
  const [, setStatusVersion] = useState(0)
  const [partnerTyping, setPartnerTyping] = useState(() =>
    Boolean(partnerId && heard.dmTypingUsers(roomId).includes(partnerId)),
  )
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState<Attachment | null>(null)
  const bottom = useRef<HTMLLIElement>(null)
  const me = heard.userId
  const room = heard.matrix.getRoom(roomId)
  const latestOutgoingId = useMemo(() => latestOutgoingMessageId(messages, me), [messages, me])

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
    if (!partnerId || !latestOutgoingId) return
    const refreshStatus = (): void => setStatusVersion((version) => version + 1)
    return heard.onDmDeliveryStatus(roomId, latestOutgoingId, refreshStatus)
  }, [heard, roomId, partnerId, latestOutgoingId])

  useEffect(() => {
    if (!partnerId) return
    return heard.onDmTyping(roomId, (userIds) => setPartnerTyping(userIds.includes(partnerId)))
  }, [heard, roomId, partnerId])

  const latestIncomingId = useMemo(
    () => messages.findLast((message) => message.sender !== me)?.eventId ?? null,
    [messages, me],
  )

  useEffect(() => {
    if (!partnerId || !latestIncomingId) return
    const markRead = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return
      try {
        await heard.markDmRead(roomId, latestIncomingId)
      } catch {
        // A later sync or visibility change retries this without interrupting the conversation.
      }
    }
    const markReadWhenVisible = (): void => void markRead()
    markReadWhenVisible()
    document.addEventListener('visibilitychange', markReadWhenVisible)
    window.addEventListener('focus', markReadWhenVisible)
    return () => {
      document.removeEventListener('visibilitychange', markReadWhenVisible)
      window.removeEventListener('focus', markReadWhenVisible)
    }
  }, [heard, roomId, partnerId, latestIncomingId])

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
      <ol data-testid="messages" className="chat-messages">
        {messages.map((m) => {
          const status =
            partnerId && m.eventId === latestOutgoingId && room
              ? dmMessageStatus(heard, roomId, m.eventId)
              : null
          return (
            <li
              key={m.eventId}
              id={`message-${m.eventId}`}
              tabIndex={-1}
              data-sender={m.sender === me ? 'me' : 'them'}
              className={`chat-message rounded-2xl px-4 py-2 text-base ${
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
                  className="block w-80 max-w-full cursor-zoom-in"
                  onClick={() => setZoomed(m.image!)}
                >
                  <AttachmentImage heard={heard} attachment={m.image} alt={m.body} />
                </button>
              ) : (
                m.body
              )}
              {m.aiReply && (
                <span className="mt-2 block text-xs opacity-70">
                  {m.aiReply.units} {m.aiReply.units === 1 ? 'unit' : 'units'} · Preview, not
                  charged
                </span>
              )}
              <span className="mt-1 flex items-center justify-end gap-2 text-xs opacity-70">
                <time
                  data-testid="message-time"
                  dateTime={new Date(m.ts).toISOString()}
                  title={exactMessageTime(m.ts)}
                >
                  {messageTime(m.ts)}
                </time>
                {status ? (
                  <span data-testid="dm-message-status">
                    {status === 'read' ? 'Read' : status === 'received' ? 'Received' : 'Sent'}
                  </span>
                ) : null}
              </span>
            </li>
          )
        })}
        <li ref={bottom} aria-hidden="true" className="h-px shrink-0" />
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
      {partnerId ? (
        <p
          data-testid="dm-partner-typing"
          role="status"
          aria-live="polite"
          className="chat-presence"
        >
          {partnerTyping ? `${partnerName ?? 'They'} is replying…` : '\u00a0'}
        </p>
      ) : null}
      <ChatComposer
        roomId={roomId}
        text={text}
        sending={sending}
        onChange={setText}
        onSubmit={send}
        onPick={sendPhotos}
      />
    </>
  )
}

/** Shared composer for conversations and their responsive Storybook examples. */
export function ChatComposer({
  roomId,
  text,
  sending,
  onChange,
  onSubmit,
  onPick,
}: {
  roomId: string
  text: string
  sending: boolean
  onChange: (text: string) => void
  onSubmit: (event: FormEvent) => void
  onPick: (files: File[]) => void
}) {
  return (
    <form aria-label="Compose" onSubmit={onSubmit} className="chat-composer">
      <input
        aria-label="Message"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Message"
        autoComplete="off"
        className="h-12 min-w-0 flex-1 rounded-full border border-gray-300 bg-white px-4 text-base dark:border-gray-700 dark:bg-gray-900"
      />
      <PhotoPicker
        id={`chat-photo-${roomId}`}
        testId="chat-photo-input"
        video
        compact
        multiple
        disabled={sending}
        onPick={onPick}
      />
      <button
        type="submit"
        disabled={sending || !text.trim()}
        className="h-12 rounded-full bg-gray-900 px-5 text-base font-medium text-white disabled:opacity-60 dark:bg-white dark:text-gray-900"
      >
        Send
      </button>
    </form>
  )
}
