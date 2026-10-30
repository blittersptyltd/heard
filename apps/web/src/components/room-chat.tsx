'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  UploadTooLargeError,
  loadOlder,
  markGroupChatRead,
  dmLikes,
  toggleDmLike,
  roomMessages,
  sendImage,
  sendVideo,
  mediaUploadLimit,
  watchRoom,
  chatLinkPreviews,
  type HeardClient,
  type HeardMessage,
  type Attachment,
} from '@heard/core'
import { AttachmentVideo } from '@/components/attachment-video'
import { prepareVideo, VideoInputError, isVideoFile } from '@/lib/client/videos'
import { prepareImage } from '@/lib/client/images'
import { AttachmentImage } from '@/components/attachment-image'
import { PhotoViewer } from '@/components/post-images'
import { EmojiPicker } from '@/components/emoji-picker'
import { PhotoPicker } from '@/components/photo-picker'
import { LikePeople } from '@/components/like-people'
import { AgentBadge } from '@/components/agent-badge'
import { aiReplyUnitsLabel } from '@/lib/client/ai-billing'
import {
  attachLinkPreview,
  ComposerLinkPreview,
  LinkedText,
  MessageLinkPreview,
  useLinkPreviewDraft,
} from '@/components/link-preview'

type DmMessageStatus = 'sent' | 'received' | 'read'
type DmStatusClient = Pick<HeardClient, 'dmDeliveryStatus'>

/** What the status line under your latest message says, and its fuller hover text. */
export interface MessageStatusLabel {
  text: string
  title?: string
}

/** Local send state first; then the DM's delivery state or, in a group, who has read it. */
export function messageStatusLabel(
  message: Pick<HeardMessage, 'sendState'>,
  delivery:
    { kind: 'dm'; status: DmMessageStatus } | { kind: 'group'; readers: string[]; others: number },
): MessageStatusLabel {
  if (message.sendState === 'sending') return { text: 'Sending…' }
  if (message.sendState === 'failed') return { text: 'Not sent' }
  if (delivery.kind === 'dm')
    return {
      text:
        delivery.status === 'read' ? 'Read' : delivery.status === 'received' ? 'Received' : 'Sent',
    }
  const { readers, others } = delivery
  if (!readers.length) return { text: 'Sent' }
  const title = `Read by ${readers.join(', ')}`
  if (others > 1 && readers.length >= others) return { text: 'Read by everyone', title }
  if (readers.length === 1) return { text: `Read by ${readers[0]}`, title }
  if (readers.length === 2) return { text: `Read by ${readers[0]} and ${readers[1]}`, title }
  return { text: `Read by ${readers.length}`, title }
}

/** "Ann is replying…", "Ann and Ben are replying…", "Several people are replying…". */
export function typingLabel(names: string[]): string | null {
  if (!names.length) return null
  if (names.length === 1) return `${names[0]} is replying…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are replying…`
  return 'Several people are replying…'
}

type Room = ReturnType<HeardClient['matrix']['getRoom']>

function memberName(room: Room, userId: string): string {
  return room?.getMember(userId)?.name ?? userId
}

/** Renew our own typing notification while the draft changes; clear it when it empties. */
function useOwnTyping(heard: HeardClient, roomId: string, text: string): () => void {
  const lastSent = useRef(0)
  const clear = useCallback((): void => {
    if (!lastSent.current) return
    lastSent.current = 0
    void heard.setTyping(roomId, false).catch(() => undefined)
  }, [heard, roomId])
  useEffect(() => {
    if (!text.trim()) return clear()
    if (Date.now() - lastSent.current < 10_000) return
    lastSent.current = Date.now()
    void heard.setTyping(roomId, true, 30_000).catch(() => undefined)
  }, [heard, roomId, text, clear])
  useEffect(() => clear, [clear])
  return clear
}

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
  groupChat = false,
}: {
  heard: HeardClient
  roomId: string
  partnerId?: string
  partnerName?: string
  /** A Messages group chat: always name senders and send read receipts for unread counts. */
  groupChat?: boolean
}) {
  const [messages, setMessages] = useState<HeardMessage[]>([])
  const [, setStatusVersion] = useState(0)
  const [typingIds, setTypingIds] = useState<string[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [liking, setLiking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState<Attachment | null>(null)
  const bottom = useRef<HTMLLIElement>(null)
  const me = heard.userId
  const room = heard.matrix.getRoom(roomId)
  const latestOutgoingId = useMemo(() => latestOutgoingMessageId(messages, me), [messages, me])
  // Encrypted chats (nearly all of them) never fetch or show cards: links stay plain text.
  const previewsOn = chatLinkPreviews(room)
  const linkDraft = useLinkPreviewDraft(heard, previewsOn ? text : '')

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
    if (!latestOutgoingId || latestOutgoingId.startsWith('~')) return
    const refreshStatus = (): void => setStatusVersion((version) => version + 1)
    if (partnerId) return heard.onDmDeliveryStatus(roomId, latestOutgoingId, refreshStatus)
    if (groupChat) return heard.onReadBy(roomId, latestOutgoingId, refreshStatus)
  }, [heard, roomId, partnerId, groupChat, latestOutgoingId])

  useEffect(() => {
    if (!partnerId && !groupChat) return
    try {
      return heard.onTyping(roomId, (userIds) =>
        setTypingIds(partnerId ? userIds.filter((id) => id === partnerId) : userIds),
      )
    } catch {
      return undefined
    }
  }, [heard, roomId, partnerId, groupChat])

  const clearOwnTyping = useOwnTyping(heard, roomId, partnerId || groupChat ? text : '')

  const latestIncomingId = useMemo(
    () => messages.findLast((message) => message.sender !== me)?.eventId ?? null,
    [messages, me],
  )

  useEffect(() => {
    if ((!partnerId && !groupChat) || !latestIncomingId) return
    const markRead = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return
      try {
        if (partnerId) await heard.markDmRead(roomId, latestIncomingId)
        else await markGroupChatRead(heard.matrix, roomId, latestIncomingId)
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
  }, [heard, roomId, partnerId, groupChat, latestIncomingId])

  useEffect(() => {
    const event = new URLSearchParams(window.location.search).get('event')
    const target = event ? document.getElementById(`message-${event}`) : null
    if (target) {
      target.scrollIntoView({ block: 'center' })
      target.focus({ preventScroll: true })
    } else bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  async function like(eventId: string): Promise<void> {
    if (liking) return
    setLiking(eventId)
    setError(null)
    try {
      await toggleDmLike(heard.matrix, roomId, eventId)
      setStatusVersion((version) => version + 1)
    } catch {
      setError('Could not update your like. Try again.')
    } finally {
      setLiking(null)
    }
  }

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    const body = text.trim()
    if (!body) return
    setError(null)
    const target = heard.matrix.getRoom(roomId)
    let preview: Awaited<ReturnType<typeof attachLinkPreview>> | undefined
    try {
      // Only in an unencrypted chat: the sender's card travels in the event; readers never fetch.
      if (linkDraft.preview && linkDraft.link && target) {
        setSending(true)
        preview = await attachLinkPreview(heard, target, linkDraft.preview, linkDraft.link)
      }
    } catch {
      setSending(false)
      setError('Could not send. Try again.')
      return
    }
    setSending(false)
    // The message appears straight away as "Sending…" (Matrix local echo); the field is free.
    setText('')
    clearOwnTyping()
    try {
      await heard.sendText(roomId, body, preview)
    } catch {
      // Drop the failed echo and give the words back rather than leaving a stuck bubble.
      for (const pending of target?.getPendingEvents() ?? [])
        if (pending.status === 'not_sent' && pending.getContent().body === body)
          heard.matrix.cancelPendingEvent(pending)
      setText((current) => current || body)
      setError('Could not send. Try again.')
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

  const showSender = groupChat || (room?.getJoinedMemberCount() ?? 0) > 2

  return (
    <>
      <ol data-testid="messages" className="chat-messages">
        {messages.map((m) => {
          const heart = room && partnerId ? dmLikes(room, m.eventId, me) : null
          const latestMine = m.eventId === latestOutgoingId && room
          const status =
            m.sender !== me || !room
              ? null
              : m.sendState === 'failed' || (m.sendState === 'sending' && latestMine)
                ? messageStatusLabel(m, { kind: 'group', readers: [], others: 0 })
                : latestMine && partnerId
                  ? messageStatusLabel(m, {
                      kind: 'dm',
                      status: dmMessageStatus(heard, roomId, m.eventId),
                    })
                  : latestMine && groupChat
                    ? messageStatusLabel(m, {
                        kind: 'group',
                        readers: heard.readBy(roomId, m.eventId).map((id) => memberName(room, id)),
                        others: Math.max(0, room.getJoinedMemberCount() - 1),
                      })
                    : null
          return (
            <ChatMessageRow
              key={m.eventId}
              id={`message-${m.eventId}`}
              mine={m.sender === me}
              feedback={
                heart &&
                m.wasEncrypted &&
                !m.eventId.startsWith('~') &&
                (m.sender !== me || heart.count > 0) ? (
                  <DmLikeButton
                    people={<LikePeople heard={heard} roomId={roomId} userIds={heart.userIds} />}
                    count={heart.count}
                    liked={heart.mine}
                    readOnly={m.sender === me}
                    disabled={liking !== null}
                    onClick={() => void like(m.eventId)}
                  />
                ) : null
              }
            >
              {showSender && m.sender !== me ? (
                <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
                  {room?.getMember(m.sender)?.name ?? m.sender}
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
                <LinkedText text={m.body} />
              )}
              {previewsOn && m.preview && !m.image && !m.video ? (
                <MessageLinkPreview heard={heard} preview={m.preview} />
              ) : null}
              {m.aiReply && (
                <span className="mt-2 block text-xs opacity-70">
                  {aiReplyUnitsLabel(m.aiReply.units, Boolean(m.image))}
                </span>
              )}
              <MessageMeta ts={m.ts} status={status} />
            </ChatMessageRow>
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
      {partnerId || groupChat ? (
        <ChatTyping
          testId={partnerId ? 'dm-partner-typing' : 'chat-typing'}
          label={typingLabel(
            typingIds.map((id) =>
              id === partnerId && partnerName ? partnerName : memberName(room, id),
            ),
          )}
        />
      ) : null}
      <ChatComposer
        roomId={roomId}
        text={text}
        sending={sending}
        onChange={setText}
        onSubmit={send}
        onPick={sendPhotos}
        linkPreview={
          previewsOn ? (
            <ComposerLinkPreview heard={heard} draft={linkDraft} disabled={sending} />
          ) : undefined
        }
      />
    </>
  )
}

/** Time and, on your latest message, its status. Shared with Storybook. */
export function MessageMeta({ ts, status }: { ts: number; status: MessageStatusLabel | null }) {
  return (
    <span className="mt-1 flex flex-wrap items-center justify-end gap-2 text-xs">
      <time
        data-testid="message-time"
        dateTime={new Date(ts).toISOString()}
        title={exactMessageTime(ts)}
      >
        {messageTime(ts)}
      </time>
      {status ? (
        <span
          data-testid="dm-message-status"
          data-status={status.text}
          title={status.title}
          className={status.text === 'Not sent' ? 'font-semibold' : undefined}
        >
          {status.text}
        </span>
      ) : null}
    </span>
  )
}

/** The line above the composer that says who is replying; keeps its height when empty. */
export function ChatTyping({ label, testId }: { label: string | null; testId: string }) {
  return (
    <p data-testid={testId} role="status" aria-live="polite" className="chat-presence">
      {label ?? '\u00a0'}
    </p>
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
  linkPreview,
}: {
  roomId: string
  text: string
  sending: boolean
  onChange: (text: string) => void
  onSubmit: (event: FormEvent) => void
  onPick: (files: File[]) => void
  /** Optional row above the field: the link card that will be sent, or its status. */
  linkPreview?: ReactNode
}) {
  const field = useRef<HTMLInputElement>(null)
  return (
    <form aria-label="Compose" onSubmit={onSubmit} className="chat-composer">
      {linkPreview}
      {/* The emoji button sits inside the field's right edge; the field pads for it. */}
      <div className="relative min-w-0">
        <input
          ref={field}
          aria-label="Message"
          value={text}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Message"
          autoComplete="off"
          className="h-12 w-full min-w-0 rounded-full border border-gray-300 bg-white pr-12 pl-4 text-base dark:border-gray-700 dark:bg-gray-900"
        />
        <EmojiPicker
          target={field}
          value={text}
          onChange={onChange}
          disabled={sending}
          className="!absolute top-0.5 right-0.5"
        />
      </div>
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

/** Keep feedback beside the bubble without adding height to the message footer. */
export function ChatMessageRow({
  children,
  feedback,
  mine,
  id,
}: {
  children: ReactNode
  feedback?: ReactNode
  mine: boolean
  id?: string
}) {
  return (
    <li
      id={id}
      tabIndex={-1}
      data-sender={mine ? 'me' : 'them'}
      className={`chat-message-row ${feedback ? 'has-feedback' : ''} ${mine ? 'self-end' : 'self-start'}`}
    >
      <div
        className={`chat-message rounded-2xl px-4 py-2 text-base ${
          mine
            ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900'
            : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100'
        }`}
      >
        {children}
      </div>
      {feedback && <div className="chat-message-feedback">{feedback}</div>}
    </li>
  )
}

/** Shared with Storybook so mobile feedback uses the production control. */
export function DmLikeButton({
  people,
  count,
  liked,
  readOnly = false,
  disabled = false,
  onClick,
}: {
  people?: ReactNode
  count: number
  liked: boolean
  readOnly?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  if (readOnly)
    return count ? <span className="inline-flex items-center">❤️ {people ?? count}</span> : null
  return (
    <span className="inline-flex items-center">
      <button
        type="button"
        data-testid="dm-like"
        aria-label={liked ? 'Unlike message' : 'Like message'}
        aria-pressed={liked}
        disabled={disabled}
        onClick={onClick}
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill={liked ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.7"
          className={liked ? 'text-rose-500' : 'opacity-60'}
        >
          <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
        </svg>
        {!people && count > 0 && <span>{count}</span>}
      </button>
      {people}
    </span>
  )
}
