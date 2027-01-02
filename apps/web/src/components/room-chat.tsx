'use client'
import { TABLET_QUERY } from '@/lib/client/messenger'
import { HermesLiveReply, useHermesLive, visibleHermesReply, hermesCaption } from './hermes-mirror'
import { ComposerSubmitButton } from './composer-submit-button'

import { ChatSkeleton } from '@/components/feed-loading'

import {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  contactDisplayName,
  isAgentUserId,
  isPersonaUserId,
  prepareSocialPhotos,
  sendSocialPhotos,
  sendManagementApproval,
  sendManagementAnswer,
  managementMessageStatus,
  managementChannel,
  prepareManagementMessage,
  sendManagementMessage,
  MAX_MANAGEMENT_IMAGES,
  ManagementInputError,
  UploadTooLargeError,
  loadOlderMessages,
  restoreHistoryCache,
  startChatTiming,
  catchUpHistory,
  saveHistoryCache,
  markGroupChatRead,
  dmLikesByMessage,
  toggleDmLike,
  chatHistoryState,
  HERMES_HISTORY_MS,
  hermesHistoryCutoff,
  nextHermesExpiry,
  roomMessageSnapshot,
  latestIncomingReceiptId,
  sendImage,
  sendVideo,
  mediaUploadLimit,
  watchRoom,
  chatLinkPreviews,
  type HeardClient,
  type HeardMessage,
  type HermesLive,
  type Attachment,
} from '@heard/core'
import { MessageActions, MessageMarkdown, MessagePresentation } from '@/components/message-markdown'
import { chatDraft, type ChatDraft } from '@/lib/client/chat-drafts'
import { useConversationScroll } from '@/components/messenger-layout'
import {
  CommandQuestions,
  CommandApprovals,
  CommandPicker,
  useManagementControls,
} from './management-commands'
import {
  useHistoryLoading,
  ManagementTyping,
  TypingChip,
  useManagementActivity,
} from '@/components/management-activity'
import { AttachmentVideo } from '@/components/attachment-video'
import { prepareVideo, VideoInputError, isVideoFile } from '@/lib/client/videos'
import {
  prepareImage,
  prepareManagementImage,
  managementImageSelectionError,
} from '@/lib/client/images'
import { AttachmentImage } from '@/components/attachment-image'
import { PhotoViewer } from '@/components/post-images'
import { EmojiPicker } from '@/components/emoji-picker'
import { PhotoPicker } from '@/components/photo-picker'
import { LikePeople } from '@/components/like-people'
import { AgentBadge } from '@/components/agent-badge'
import { Avatar } from '@/components/person'
import { DropHint } from '@/components/drop-hint'
import {
  pastedImages,
  rejectedFilesMessage,
  splitAttachable,
  useFileDrop,
} from '@/lib/client/file-drop'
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

/** Authenticated connector acknowledgement wins over a stale local echo. */
export function messageStatusLabel(
  message: Pick<HeardMessage, 'sendState'>,
  delivery:
    | { kind: 'dm'; status: DmMessageStatus }
    | { kind: 'group'; readers: string[]; others: number }
    | { kind: 'management'; status: ReturnType<typeof managementMessageStatus> },
): MessageStatusLabel {
  if (
    delivery.kind === 'management' &&
    delivery.status &&
    ['Queued', 'Sent', 'Read'].includes(delivery.status)
  )
    return { text: delivery.status }
  if (message.sendState === 'sending') return { text: 'Sending…' }
  if (message.sendState === 'failed') return { text: 'Not sent' }
  if (delivery.kind === 'management') return { text: delivery.status ?? 'Sending…' }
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

// Reuse both formatters across the visible rows and receipt updates.
const shortTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

export function messageTime(ts: number): string {
  return shortTime.format(ts)
}

export function exactMessageTime(ts: number): string {
  return fullTime.format(ts)
}

/** Messages from one sender within five minutes read as one run: one name, one portrait. */
const RUN_GAP_MS = 5 * 60_000

/** For each message: does it start a sender's run, and does it end one? */
export function senderRuns(
  messages: Pick<HeardMessage, 'sender' | 'ts'>[],
): { first: boolean; last: boolean }[] {
  const same = (a?: Pick<HeardMessage, 'sender' | 'ts'>, b?: Pick<HeardMessage, 'sender' | 'ts'>) =>
    Boolean(a && b && a.sender === b.sender && Math.abs(b.ts - a.ts) <= RUN_GAP_MS)
  return messages.map((message, i) => ({
    first: !same(messages[i - 1], message),
    last: !same(message, messages[i + 1]),
  }))
}

/** A group chat sender's small round portrait; opens their column profile when it can. */
export function SenderPortrait({
  heard,
  userId,
  name,
  mxc,
  src,
  onOpen,
}: {
  heard: HeardClient | null
  userId: string
  name: string
  mxc: string | null
  /** Storybook: a picture without a homeserver. */
  src?: string
  onOpen?: (userId: string) => void
}) {
  const avatar = <Avatar heard={heard} mxc={mxc} src={src} userId={userId} name={name} size={32} />
  if (!onOpen) return <span aria-hidden="true">{avatar}</span>
  return (
    <button
      type="button"
      data-testid="sender-portrait"
      aria-label={`View profile: ${name}`}
      onClick={() => onOpen(userId)}
      className="block rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {avatar}
    </button>
  )
}

/** The sender's name above the first message of a run; a button when it opens the profile. */
export function SenderName({
  userId,
  name,
  badge,
  onOpen,
}: {
  userId: string
  name: string
  badge?: ReactNode
  onOpen?: (userId: string) => void
}) {
  return (
    <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
      {onOpen ? (
        <button
          type="button"
          data-testid="sender-name"
          onClick={() => onOpen(userId)}
          className="min-w-0 truncate text-left font-medium hover:underline focus-visible:underline"
        >
          {name}
        </button>
      ) : (
        <span className="min-w-0 truncate">{name}</span>
      )}
      {badge}
    </span>
  )
}

// On phones opening a conversation always means catching up, even from an old notification.
function linkedMessage() {
  return window.matchMedia(TABLET_QUERY).matches
    ? new URLSearchParams(window.location.search).get('event')
    : null
}

const CHAT_PAGE = 60
const noLikes = { count: 0, mine: false, userIds: [] as string[] }

/** Keep the full transcript for receipts. Only mount the tail until the reader asks for more. */
export function chatWindowStart(
  messages: HeardMessage[],
  limit: number,
  target: string | null,
  anchor?: HeardMessage,
) {
  const start = Math.max(0, messages.length - limit)
  if (!start) return 0
  if (!anchor && !target) return start
  const index = messages.findIndex(
    (message) =>
      (target && !message.hermesMirror && message.eventId === target) ||
      (anchor &&
        (anchor.hermesMirrorId
          ? message.hermesMirrorId === anchor.hermesMirrorId
          : message.eventId === anchor.eventId)),
  )
  return index < 0 ? start : Math.min(index, start)
}

/** Message list plus composer for any encrypted room. DMs and groups share it. */
export function RoomChat({
  heard,
  roomId,
  partnerId,
  partnerName,
  groupChat = false,
  chatKind,
  onOpenProfile,
}: {
  heard: HeardClient
  roomId: string
  partnerId?: string
  partnerName?: string
  /** A Messages group chat: always name senders and send read receipts for unread counts. */
  chatKind?: 'social' | 'direct'
  groupChat?: boolean
  /** Opens a sender's column profile (group chats: tapping their portrait or name). */
  onOpenProfile?: (userId: string) => void
}) {
  const [originalHistory, setOriginalHistory] = useState(false)
  const [hasMirror, setHasMirror] = useState(false)
  const [{ messages, start, limit }, setWindow] = useState({
    messages: [] as HeardMessage[],
    start: 0,
    limit: CHAT_PAGE,
  })
  const prepend = useRef<{ height: number; top: number } | null>(null)
  const [likes, setLikes] = useState<ReturnType<typeof dmLikesByMessage>>()
  const [, setStatusVersion] = useState(0)
  const [typingIds, setTypingIds] = useState<string[]>([])
  const draft = chatDraft(heard, heard.userId, heard.deviceId, roomId)
  const { setError } = draft
  const [liking, setLiking] = useState<string | null>(null)
  const [zoomed, setZoomed] = useState<Attachment | null>(null)
  const historyLoader = useRef<(() => Promise<void>) | null>(null)
  const [history, setHistory] = useState({
    loading: true,
    hasMore: true,
    error: false,
    undecryptable: 0,
  })

  const { timeline, following: followingRef } = useConversationScroll(roomId, !history.loading)

  useHistoryLoading(roomId, history.loading)

  const me = heard.userId
  const room = heard.matrix.getRoom(roomId)
  const management =
    room?.currentState.getStateEvents('au.heard.management', '')?.getContent()?.owner === me
  const activity = useManagementActivity(heard, management ? roomId : null)
  const controls = useManagementControls(heard, management ? roomId : null)
  const stream = useHermesLive(heard, management ? roomId : null)
  const live = visibleHermesReply(stream, messages, me)
  const latestOutgoingId = useMemo(() => latestOutgoingMessageId(messages, me), [messages, me])
  // Encrypted chats (nearly all of them) never fetch or show cards: links stay plain text.
  const previewsOn = chatLinkPreviews(room)

  useEffect(() => {
    const matrix = heard.matrix
    const target = matrix.getRoom(roomId)
    if (!target) return
    let cancelled = false
    const finishTiming = startChatTiming('first-readable')
    let loading = false
    let cacheTimer: ReturnType<typeof setTimeout> | undefined
    let expiryTimer: ReturnType<typeof setTimeout> | undefined
    let refreshFrame: number | undefined
    const targetId = linkedMessage()
    const refresh = (): void => {
      if (cancelled) return
      const { ordinary, mirror } = roomMessageSnapshot(target)
      setHasMirror(mirror !== null)
      const visible = originalHistory ? ordinary : (mirror ?? ordinary)
      if (visible.length) finishTiming()
      const following = followingRef.current
      setWindow((previous) => {
        const anchor = following ? undefined : previous.messages[previous.start]
        const start = chatWindowStart(visible, previous.limit, targetId, anchor)
        return { messages: visible, start, limit: previous.limit }
      })
      setLikes(dmLikesByMessage(target, me))
      // A continuous stream of acknowledgements must not postpone every cache write.
      cacheTimer ??= setTimeout(() => {
        cacheTimer = undefined
        if (!cancelled) void saveHistoryCache(matrix, target)
      }, 500)
      // An idle conversation can stay open across the seven-day boundary.
      // Wake only when a message expires, grouping nearby expirations.
      if (expiryTimer) clearTimeout(expiryTimer)
      const expiresAt = nextHermesExpiry(target, visible)
      if (expiresAt !== undefined)
        expiryTimer = setTimeout(
          refresh,
          Math.max(1000, Math.min(HERMES_HISTORY_MS, expiresAt - Date.now() + 1)),
        )
      const { reachedLimit, undecryptable } = chatHistoryState(target)
      const canPaginate = target.oldState.paginationToken !== null
      setHistory((value) => {
        const hasMore = !reachedLimit && (value.hasMore || canPaginate)
        return value.undecryptable === undecryptable && value.hasMore === hasMore
          ? value
          : { ...value, undecryptable, hasMore }
      })
    }
    const scheduleRefresh = () => {
      if (cancelled || refreshFrame !== undefined) return
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = undefined
        refresh()
      })
    }
    refresh()
    const stop = watchRoom(matrix, roomId, scheduleRefresh)
    const load = async (initial = false): Promise<void> => {
      if (loading || cancelled) return
      loading = true
      setHistory({ loading: true, hasMore: true, error: false, undecryptable: 0 })
      const element = timeline.current
      const height = element?.scrollHeight ?? 0
      const top = element?.scrollTop ?? 0
      const preserve = !initial && !followingRef.current
      try {
        let cached = 0
        if (initial) {
          cached = await restoreHistoryCache(matrix, target)
        }
        if (cancelled) return
        const result = await loadOlderMessages(matrix, target, {
          initial,
          mirror: !originalHistory,
          cancelled: () => cancelled,
        })
        if (cancelled) return
        refresh()
        setHistory({ ...result, loading: false, error: false })
        if (initial && cached > 0) {
          void catchUpHistory(matrix, target, () => cancelled)
            .then(() => {
              if (!cancelled) refresh()
            })
            .catch(() => {
              /* Cached messages stay available; pagination can retry. */
            })
        }
        if (preserve)
          requestAnimationFrame(() => {
            if (!cancelled && element) element.scrollTop = top + element.scrollHeight - height
          })
      } catch {
        if (!cancelled) setHistory((value) => ({ ...value, loading: false, error: true }))
      } finally {
        loading = false
      }
    }
    historyLoader.current = () => load()
    void load(true)
    return () => {
      cancelled = true
      historyLoader.current = null
      if (cacheTimer) clearTimeout(cacheTimer)
      if (expiryTimer) clearTimeout(expiryTimer)
      if (refreshFrame !== undefined) cancelAnimationFrame(refreshFrame)
      void saveHistoryCache(matrix, target)
      stop()
    }
  }, [heard, me, roomId, timeline, followingRef, originalHistory])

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

  const readOnEntry = useRef(true)
  const latestIncomingId = useMemo(() => latestIncomingReceiptId(messages, me), [messages, me])

  useEffect(() => {
    if ((!partnerId && !groupChat) || !latestIncomingId || history.loading) return
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    let retryMs = 1000
    let reading = false
    const markRead = async (): Promise<void> => {
      if (
        stopped ||
        reading ||
        document.visibilityState !== 'visible' ||
        (!readOnEntry.current && !followingRef.current)
      )
        return
      reading = true
      try {
        if (partnerId) await heard.markDmRead(roomId, latestIncomingId)
        else await markGroupChatRead(heard.matrix, roomId, latestIncomingId)
        readOnEntry.current = false
        clearTimeout(retry)
      } catch {
        reading = false
        if (stopped || retry) return
        retry = setTimeout(() => {
          retry = undefined
          void markRead()
        }, retryMs)
        retryMs = Math.min(30000, retryMs * 2)
      }
    }
    const markReadWhenVisible = (): void => void markRead()
    const element = timeline.current
    element?.addEventListener('scroll', markReadWhenVisible, { passive: true })
    markReadWhenVisible()
    document.addEventListener('visibilitychange', markReadWhenVisible)
    window.addEventListener('focus', markReadWhenVisible)
    return () => {
      stopped = true
      clearTimeout(retry)
      element?.removeEventListener('scroll', markReadWhenVisible)
      document.removeEventListener('visibilitychange', markReadWhenVisible)
      window.removeEventListener('focus', markReadWhenVisible)
    }
  }, [
    heard,
    roomId,
    partnerId,
    groupChat,
    latestIncomingId,
    history.loading,
    followingRef,
    timeline,
  ])

  const displayed = useMemo(() => messages.slice(start), [messages, start])
  // A decrypted cache row can disappear while its live replacement decrypts.
  // Focus that replacement once without pulling readers back on every update.
  const focusedLink = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const event = linkedMessage()
    if (!event) return
    // A Hermes event can carry many rows. Its first row is not a message deep link.
    const target = document.getElementById(`message-${event}`)
    if (target && timeline.current?.contains(target) && target !== focusedLink.current) {
      followingRef.current = false
      focusedLink.current = target
      target.scrollIntoView({ block: 'center' })
      target.focus({ preventScroll: true })
    }
  }, [displayed, timeline, followingRef])

  async function like(eventId: string): Promise<void> {
    if (liking) return
    setLiking(eventId)
    setError(null)
    try {
      await toggleDmLike(heard.matrix, roomId, eventId)
      if (room) setLikes(dmLikesByMessage(room, me))
    } catch {
      setError('Could not update your like. Try again.')
    } finally {
      setLiking(null)
    }
  }

  const showSender = groupChat || (room?.getJoinedMemberCount() ?? 0) > 2
  const runs = useMemo(() => senderRuns(displayed), [displayed])
  useLayoutEffect(() => {
    const element = timeline.current
    const before = prepend.current
    if (before && element)
      element.scrollTo({
        top: before.top + element.scrollHeight - before.height,
        behavior: 'instant',
      })
    prepend.current = null
  }, [limit, timeline])

  return (
    <>
      {controls?.session?.mirror && controls.session.mirror.status !== 'live' ? (
        <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
          {controls.session.mirror.status === 'syncing'
            ? 'Syncing Hermes Bot Chat history…'
            : 'Hermes history sync is delayed. Your messages are retained.'}
        </p>
      ) : null}
      <ol ref={timeline} data-chat-kind={chatKind} data-testid="messages" className="chat-messages">
        {hasMirror ? (
          <li className="text-center">
            <button
              type="button"
              className="min-h-11 text-sm text-muted-foreground underline"
              onClick={() => {
                setWindow({ messages: [], start: 0, limit: CHAT_PAGE })
                followingRef.current = true
                setOriginalHistory((value) => !value)
              }}
            >
              {originalHistory ? 'Return to Hermes Bot Chat' : 'View original Heard history'}
            </button>
          </li>
        ) : null}
        <li>
          <ChatHistoryStatus
            {...history}
            hermes={!!room && !!hermesHistoryCutoff(room)}
            hasMore={start > 0 || history.hasMore}
            onLoad={() => {
              followingRef.current = false
              const element = timeline.current
              if (start && element)
                prepend.current = { height: element.scrollHeight, top: element.scrollTop }
              const next = Math.max(0, start - CHAT_PAGE)
              setWindow({
                messages,
                start: next,
                limit: messages.length - next + (start ? 0 : CHAT_PAGE),
              })
              if (!start) void historyLoader.current?.()
            }}
          />
        </li>
        {!start && !history.hasMore && !history.loading && !history.error ? (
          <li className="conversation-introduction px-3 py-6 text-center text-sm text-muted-foreground">
            <h1 className="mb-1 text-base font-semibold text-foreground">
              {groupChat ? room?.name || 'Group chat' : partnerName || 'Conversation'}
            </h1>
            <p>
              Conversation between{' '}
              {room
                ?.getJoinedMembers()
                .map((member) => contactDisplayName(heard.matrix, member.userId, member.name))
                .join(', ') || 'you and your contact'}
            </p>
          </li>
        ) : null}
        {displayed.map((m, index) => {
          const run = runs[index]!
          const incoming = m.sender !== me
          const body =
            live?.photo === m
              ? live.text
              : incoming && m.hermesMirror
                ? hermesCaption(m.body, 'Image unavailable')
                : m.body
          const messageBody =
            incoming && isAgentUserId(m.sender) ? (
              <MessageMarkdown text={body} />
            ) : (
              <LinkedText text={body} />
            )
          const senderName = room?.getMember(m.sender)?.name ?? m.sender
          // Group chats: a portrait at the end of each incoming run, a spacer above it.
          const portrait =
            showSender && incoming ? (
              run.last ? (
                <SenderPortrait
                  heard={heard}
                  userId={m.sender}
                  name={senderName}
                  mxc={room?.getMember(m.sender)?.getMxcAvatarUrl() ?? null}
                  onOpen={onOpenProfile}
                />
              ) : (
                'spacer'
              )
            ) : undefined
          const heart = room && (partnerId || groupChat) ? (likes?.get(m.eventId) ?? noLikes) : null
          const latestMine = m.eventId === latestOutgoingId && room
          const status =
            m.hermesMirror || m.sender !== me || !room
              ? null
              : latestMine && management && !m.hermesMirror
                ? messageStatusLabel(m, {
                    kind: 'management',
                    status: managementMessageStatus(
                      room,
                      me,
                      m.eventId,
                      managementChannel(heard.matrix, room, me),
                    ),
                  })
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
                          readers: heard
                            .readBy(roomId, m.eventId)
                            .map((id) => memberName(room, id)),
                          others: Math.max(0, room.getJoinedMemberCount() - 1),
                        })
                      : null
          return (
            <ChatMessageRow
              key={m.hermesMirrorId ?? m.eventId}
              id={`message-${m.eventId}${m.hermesMirrorId ? `-${encodeURIComponent(m.hermesMirrorId)}` : ''}`}
              eventId={m.eventId}
              messageText={body}
              markdown={incoming && isAgentUserId(m.sender)}
              mine={m.sender === me}
              portrait={portrait}
              continues={!run.first}
              feedback={
                !m.hermesMirror &&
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
              {showSender && incoming && run.first ? (
                <SenderName
                  userId={m.sender}
                  name={senderName}
                  onOpen={onOpenProfile}
                  badge={<AgentBadge heard={heard} roomId={roomId} userId={m.sender} />}
                />
              ) : null}
              {m.images?.length ? (
                <div className="grid max-w-80 grid-cols-2 gap-2">
                  {m.images.map((image, i) => (
                    <button
                      key={i}
                      type="button"
                      aria-label={`Enlarge image ${i + 1}`}
                      onClick={() => setZoomed(image)}
                    >
                      <AttachmentImage heard={heard} attachment={image} alt={`Image ${i + 1}`} />
                    </button>
                  ))}
                  {body && <div className="col-span-full">{messageBody}</div>}
                </div>
              ) : m.video ? (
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
                messageBody
              )}
              {previewsOn && m.preview && !m.image && !m.video ? (
                <MessageLinkPreview heard={heard} preview={m.preview} />
              ) : null}
              {m.aiReply && (
                <span className="mt-2 block text-xs opacity-70">
                  {aiReplyUnitsLabel(m.aiReply.units, Boolean(m.image))}
                </span>
              )}
              {m.ts > 0 ? <MessageMeta ts={m.ts} status={status} /> : null}
            </ChatMessageRow>
          )
        })}
        {!originalHistory && live && !live.photo ? <HermesLiveMessage live={live} /> : null}
        {management && controls?.approvals.length ? (
          <li>
            <CommandApprovals
              key={roomId}
              controls={controls}
              onRespond={async (command) => {
                await sendManagementApproval(heard.matrix, roomId, command)
              }}
            />
          </li>
        ) : null}
        {management && controls?.questions?.length ? (
          <li>
            <CommandQuestions
              controls={controls}
              onRespond={async (answer) => {
                await sendManagementAnswer(heard.matrix, roomId, answer)
              }}
            />
          </li>
        ) : null}
        {!live &&
        stream?.phase !== 'saving' &&
        activity &&
        !(activity.phase === 'approval' && controls?.approvals.length) &&
        !(activity.phase === 'input' && controls?.questions?.length) ? (
          <ManagementTyping phase={activity.phase} elapsed={activity.elapsed} />
        ) : null}
      </ol>
      {zoomed &&
        createPortal(
          <PhotoViewer heard={heard} image={zoomed} onClose={() => setZoomed(null)} />,
          document.body,
        )}
      <RoomComposer
        heard={heard}
        roomId={roomId}
        draft={draft}
        management={management}
        socialPartner={
          !management &&
          !groupChat &&
          chatKind !== 'direct' &&
          partnerId &&
          isPersonaUserId(partnerId)
            ? partnerId
            : undefined
        }
        controls={controls}
        previewsOn={previewsOn}
        typingEnabled={Boolean(partnerId || groupChat)}
      >
        {!management && (partnerId || groupChat) ? (
          <ChatTyping
            testId={partnerId ? 'dm-partner-typing' : 'chat-typing'}
            showNames={Boolean(groupChat)}
            label={typingLabel(
              typingIds.map((id) =>
                id === partnerId && partnerName ? partnerName : memberName(room, id),
              ),
            )}
          />
        ) : null}
      </RoomComposer>
    </>
  )
}

// Draft updates must not render the timeline, receipts or agent status on each keystroke.
function RoomComposer({
  heard,
  roomId,
  draft,
  management,
  socialPartner,
  controls,
  previewsOn,
  typingEnabled,
  children,
}: {
  heard: HeardClient
  roomId: string
  draft: ChatDraft
  management: boolean
  socialPartner?: string
  controls: ReturnType<typeof useManagementControls>
  previewsOn: boolean
  typingEnabled: boolean
  children: ReactNode
}) {
  const { text, staged, sending, error, prepared } = useSyncExternalStore(
    draft.subscribe,
    draft.getSnapshot,
    draft.getSnapshot,
  )
  const { setText, setStaged, setSending, setError, setPrepared, sendLock: sendLockRef } = draft
  const linkDraft = useLinkPreviewDraft(heard, previewsOn ? text : '')
  const clearOwnTyping = useOwnTyping(heard, roomId, typingEnabled ? text : '')

  async function send(event: FormEvent): Promise<void> {
    event.preventDefault()
    const submitted = draft.getSnapshot().text
    const body = submitted.trim()
    if (management || (socialPartner && staged.length)) {
      if (sendLockRef.current || (!body && !staged.length)) return
      sendLockRef.current = true
      setSending(true)
      setError(null)
      try {
        let request = draft.getSnapshot().prepared
        if (!request) {
          const inputs = []
          for (const file of staged) inputs.push(await prepareManagementImage(file))
          request = {
            content: socialPartner
              ? await prepareSocialPhotos(heard.matrix, roomId, socialPartner, body, inputs)
              : await prepareManagementMessage(heard.matrix, roomId, body, inputs),
            transactionId: heard.matrix.makeTxnId(),
          }
          setPrepared(request)
        }
        if (socialPartner)
          await sendSocialPhotos(
            heard.matrix,
            roomId,
            socialPartner,
            request.content,
            request.transactionId,
          )
        else
          await sendManagementMessage(heard.matrix, roomId, request.content, request.transactionId)
        setPrepared(null)
        setStaged([])
        setText('')
        clearOwnTyping()
      } catch (err) {
        setError(
          err instanceof ManagementInputError
            ? err.message
            : err instanceof UploadTooLargeError
              ? `The upload limit is ${Math.round(err.limit / 1024 / 1024)} MB. Choose a smaller image. Your draft is still here.`
              : 'Could not send. Your draft is still here; press Send to retry.',
        )
      } finally {
        sendLockRef.current = false
        setSending(false)
      }
      return
    }
    if (!body || sendLockRef.current) return
    sendLockRef.current = true
    setError(null)
    const target = heard.matrix.getRoom(roomId)
    setText('')
    clearOwnTyping()
    let preview: Awaited<ReturnType<typeof attachLinkPreview>> | undefined
    try {
      // Only in an unencrypted chat: the sender's card travels in the event; readers never fetch.
      if (linkDraft.preview && linkDraft.link && target) {
        setSending(true)
        preview = await attachLinkPreview(heard, target, linkDraft.preview, linkDraft.link)
      }
    } catch {
      setSending(false)
      setText((current) => (current ? `${submitted}\n\n${current}` : submitted))
      setError('Could not send. Try again.')
      sendLockRef.current = false
      return
    }
    setSending(false)
    sendLockRef.current = false
    try {
      await heard.sendText(roomId, body, preview)
    } catch {
      // Drop the failed echo and give the words back rather than leaving a stuck bubble.
      for (const pending of target?.getPendingEvents() ?? [])
        if (pending.status === 'not_sent' && pending.getContent().body === body)
          heard.matrix.cancelPendingEvent(pending)
      setText((current) => (current ? `${submitted}\n\n${current}` : submitted))
      setError('Could not send. Try again.')
    }
  }

  /** Dropped or pasted files: the same path as the attach button, after a type check. */
  function attachFiles(files: File[]): void {
    if (management) {
      void sendPhotos(files)
      return
    }
    const { accepted, rejected } = splitAttachable(files, 'media')
    if (rejected.length) {
      setError(rejectedFilesMessage('media'))
      return
    }
    if (accepted.length) void sendPhotos(accepted)
  }

  async function sendPhotos(files: File[]): Promise<void> {
    if (
      socialPartner &&
      files.some(isVideoFile) &&
      (files.some((file) => !isVideoFile(file)) || staged.length)
    ) {
      setError('Send videos separately from photos.')
      return
    }
    if (management || (socialPartner && !files.some(isVideoFile))) {
      if (sending || prepared) return
      const issue = managementImageSelectionError(files, draft.getSnapshot().staged.length)
      if (issue) {
        setError(issue)
        return
      }
      setError(null)
      setStaged((current) => [...current, ...files])
      return
    }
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

  return (
    <>
      {error ? (
        <p role="alert" data-testid="chat-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {children}
      <ChatComposer
        commands={
          management ? <CommandPicker text={text} controls={controls} onSelect={setText} /> : null
        }
        roomId={roomId}
        text={text}
        sending={sending}
        onChange={(value) => {
          if (!prepared) setText(value)
        }}
        onSubmit={send}
        imagesOnly={management}
        stagePhotos={Boolean(socialPartner)}
        hasAttachments={staged.length > 0}
        attachmentCount={staged.length}
        draftLocked={Boolean(prepared)}
        attachments={
          staged.length ? (
            <StagedChatImages
              files={staged}
              disabled={sending || Boolean(prepared)}
              onRemove={(index) => setStaged((current) => current.filter((_, i) => i !== index))}
            />
          ) : undefined
        }
        onPick={sendPhotos}
        onDropFiles={attachFiles}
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
    <span className="message-meta mt-1 flex flex-wrap items-center justify-end gap-2 text-xs">
      <MessageActions />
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
          className={`inline-flex items-center gap-1 ${status.text === 'Not sent' ? 'font-semibold' : ''}`}
        >
          {status.text === 'Sending…' ? (
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border border-current border-r-transparent motion-reduce:animate-none"
            />
          ) : null}
          {status.text}
        </span>
      ) : null}
    </span>
  )
}

/** Reserve chip height so typing notifications do not move the composer. */
export function ChatTyping({
  label,
  testId,
  showNames = false,
}: {
  label: string | null
  testId: string
  showNames?: boolean
}) {
  return (
    <div data-testid={testId} role="status" aria-live="polite" className="chat-presence">
      {label ? (
        <>
          <span aria-hidden="true" className="shrink-0">
            <TypingChip />
          </span>
          <span className={showNames ? 'min-w-0 truncate' : 'sr-only'}>{label}</span>
        </>
      ) : null}
    </div>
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
  onDropFiles,
  linkPreview,
  commands,
  attachments,
  hasAttachments = false,
  attachmentCount = 0,
  imagesOnly = false,
  stagePhotos = false,
  draftLocked = false,
  dragging: forceDragging = false,
}: {
  roomId: string
  text: string
  sending: boolean
  onChange: (text: string) => void
  onSubmit: (event: FormEvent) => void
  onPick: (files: File[]) => void
  /** Files dropped on or pasted into the bar. Defaults to the attach button's handler. */
  onDropFiles?: (files: File[]) => void
  /** Optional row above the field: the link card that will be sent, or its status. */
  linkPreview?: ReactNode
  commands?: ReactNode
  attachments?: ReactNode
  hasAttachments?: boolean
  attachmentCount?: number
  imagesOnly?: boolean
  stagePhotos?: boolean
  draftLocked?: boolean
  /** Storybook: show the drop highlight without a real drag. */
  dragging?: boolean
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  // Keep the retry payload in its room draft while the locked field shows the send immediately.
  const lockedForSend = imagesOnly || (stagePhotos && hasAttachments)
  const fieldText = lockedForSend && sending ? '' : text
  const shiftEnter = useRef(false)
  // iOS software keyboards may emit beforeinput without an Enter keydown.
  useEffect(() => {
    const element = field.current
    if (!element) return
    const beforeInput = (event: InputEvent) => {
      if (
        !['insertLineBreak', 'insertParagraph'].includes(event.inputType) ||
        event.isComposing ||
        shiftEnter.current
      )
        return
      event.preventDefault()
      if (!sending && (element.value.trim() || hasAttachments)) element.form?.requestSubmit()
    }
    element.addEventListener('beforeinput', beforeInput)
    return () => element.removeEventListener('beforeinput', beforeInput)
  }, [sending, hasAttachments])

  const [selectionError, setSelectionError] = useState<string | null>(null)
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    const resize = () => {
      element.style.height = '48px'
      element.style.height = `${Math.min(128, Math.max(48, element.scrollHeight))}px`
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [fieldText])
  function validatedPick(files: File[], handler = onDropFiles ?? onPick) {
    const issue = imagesOnly ? managementImageSelectionError(files, attachmentCount) : null
    setSelectionError(issue)
    if (!issue) handler(files)
  }
  const take = (files: File[]) => validatedPick(files)
  const { dragging, dropProps } = useFileDrop({ disabled: sending || draftLocked, onFiles: take })
  return (
    <form
      aria-label="Compose"
      aria-describedby={`chat-drop-help-${roomId}`}
      onSubmit={(event) => {
        if (sending || (!text.trim() && !hasAttachments)) {
          event.preventDefault()
          return
        }
        setSelectionError(null)
        onSubmit(event)
      }}
      className={`chat-composer drop-target ${dragging || forceDragging ? 'is-dragging' : ''}`}
      data-testid="chat-composer"
      {...dropProps}
    >
      <span id={`chat-drop-help-${roomId}`} className="sr-only">
        {imagesOnly || stagePhotos
          ? 'Drop or paste images, then press Send.'
          : 'You can also drop or paste photos and videos here.'}
      </span>
      <DropHint
        active={dragging || forceDragging}
        label={
          stagePhotos
            ? 'Drop photos to attach or videos to send'
            : imagesOnly
              ? 'Drop to attach images'
              : 'Drop to send photos or videos'
        }
      />
      {commands}
      {linkPreview}
      {attachments}
      {lockedForSend && attachmentCount > 0 ? (
        <p
          id={`chat-image-limits-${roomId}`}
          className="col-span-full text-xs text-muted-foreground"
        >
          {attachmentCount}/{MAX_MANAGEMENT_IMAGES} images
        </p>
      ) : null}
      {selectionError ? (
        <div className="chat-selection-feedback">
          <p role="alert">{selectionError}</p>
          <button
            type="button"
            onClick={() => setSelectionError(null)}
            aria-label="Dismiss attachment notice"
          >
            ×
          </button>
        </div>
      ) : null}
      <div className="chat-composer-controls">
        {/* The emoji button sits inside the field's right edge; the field pads for it. */}
        <div className="chat-composer-field relative min-w-0">
          <textarea
            rows={1}
            ref={field}
            aria-label="Message"
            readOnly={lockedForSend && (sending || draftLocked)}
            value={fieldText}
            onChange={(e) => {
              setSelectionError(null)
              onChange(e.target.value)
            }}
            onPaste={(event) => {
              const images = pastedImages(event)
              if (images.length && !sending && !draftLocked) take(images)
            }}
            placeholder="Message"
            autoComplete="off"
            enterKeyHint="send"
            onKeyUp={() => {
              shiftEnter.current = false
            }}
            onBlur={() => {
              shiftEnter.current = false
            }}
            onKeyDown={(event) => {
              shiftEnter.current = event.key === 'Enter' && event.shiftKey
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (!sending && (text.trim() || hasAttachments))
                  event.currentTarget.form?.requestSubmit()
              }
            }}
            className="block min-h-12 w-full min-w-0 resize-none rounded-3xl border border-gray-300 bg-white py-3 pr-12 pl-4 text-base leading-6 dark:border-gray-700 dark:bg-gray-900"
          />
          <EmojiPicker
            target={field}
            value={text}
            onChange={onChange}
            disabled={sending || draftLocked}
            className="chat-composer-emoji !absolute top-0.5 right-0.5"
          />
        </div>
        <PhotoPicker
          id={`chat-photo-${roomId}`}
          testId="chat-photo-input"
          video={!imagesOnly}
          compact
          multiple
          disabled={sending || draftLocked}
          describedBy={
            lockedForSend && attachmentCount > 0 ? `chat-image-limits-${roomId}` : undefined
          }
          onPick={(files) => {
            validatedPick(files, onPick)
            field.current?.focus({ preventScroll: true })
          }}
        />
        <ComposerSubmitButton
          label="Send"
          busyLabel="Sending…"
          busy={sending}
          disabled={sending || (!text.trim() && !hasAttachments)}
          className="chat-send"
        />
      </div>
      <span role="status" className="sr-only">
        {sending ? (hasAttachments ? 'Sending images…' : 'Sending…') : ''}
      </span>
    </form>
  )
}

/** Keep transient typing activity outside the streamed message bubble. */
export function HermesLiveMessage({ live }: { live: Pick<HermesLive, 'text' | 'phase'> }) {
  const typing = live.phase === 'working' || live.phase === 'replying' || live.phase === 'tool'
  return (
    <>
      {live.text || !typing ? (
        <ChatMessageRow mine={false}>
          <HermesLiveReply live={live} />
        </ChatMessageRow>
      ) : null}
      {typing ? <ManagementTyping phase={live.phase as 'working' | 'replying' | 'tool'} /> : null}
    </>
  )
}

/** Keep feedback beside the bubble without adding height to the message footer. */
export function ChatMessageRow({
  children,
  feedback,
  mine,
  id,
  eventId,
  portrait,
  continues = false,
  messageText,
  markdown = false,
}: {
  children: ReactNode
  feedback?: ReactNode
  mine: boolean
  id?: string
  eventId?: string
  /** Group chats: the sender's portrait, or 'spacer' to keep a run's bubbles aligned. */
  portrait?: ReactNode | 'spacer'
  /** Follows a message from the same sender, so it sits closer. */
  continues?: boolean
  messageText?: string
  markdown?: boolean
}) {
  return (
    <li
      id={id}
      data-event-id={eventId}
      tabIndex={-1}
      data-sender={mine ? 'me' : 'them'}
      className={`chat-message-row ${feedback ? 'has-feedback' : ''} ${continues ? 'continues' : ''} ${mine ? 'self-end' : 'self-start'}`}
    >
      {portrait !== undefined ? (
        <div
          className="chat-portrait"
          data-testid={portrait === 'spacer' ? undefined : 'chat-portrait'}
        >
          {portrait === 'spacer' ? null : portrait}
        </div>
      ) : null}
      <div
        className={`chat-message rounded-2xl px-4 py-2 text-base ${
          mine
            ? 'bg-gray-900 text-white'
            : 'bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100'
        }`}
      >
        <MessagePresentation text={messageText} markdown={markdown}>
          {children}
        </MessagePresentation>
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
    return count ? (
      <span className="message-like-actions inline-flex items-center">❤️ {people ?? count}</span>
    ) : null
  return (
    <span className="message-like-actions inline-flex items-center">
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

/** Object URLs are scoped to the preview lifecycle, never uploaded before Send. */
export function StagedChatImages({
  files,
  disabled,
  onRemove,
}: {
  files: File[]
  disabled: boolean
  onRemove: (index: number) => void
}) {
  return (
    <div className="col-span-full flex flex-wrap gap-2" aria-label="Attached images">
      {files.map((file, i) => (
        <div key={i} className="relative w-24">
          <StagedImage file={file} />
          <button
            type="button"
            disabled={disabled}
            onClick={() => onRemove(i)}
            aria-label={`Remove image ${i + 1}`}
            className="heard-glass-action absolute top-0 right-0 flex h-11 w-11 items-center justify-center"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}

function StagedImage({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const url = URL.createObjectURL(file)
    if (image.current) image.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [file])
  // Local blob previews cannot use the Next image optimizer.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={image}
      alt={file.name || 'Attached image'}
      className="h-24 w-24 rounded-xl object-cover"
    />
  )
}

/** Explicit history recovery controls, shared with responsive examples. */
export function ChatHistoryStatus({
  loading,
  hasMore,
  error,
  undecryptable,
  hermes,
  onLoad,
}: {
  loading: boolean
  hasMore: boolean
  error: boolean
  undecryptable: number
  hermes?: boolean
  onLoad: () => void
}) {
  return (
    <div className="px-3 py-2 text-center text-sm text-muted-foreground" data-testid="chat-history">
      {loading ? (
        <ChatSkeleton compact label="Loading earlier messages…" />
      ) : error ? (
        <p role="alert">
          Could not load earlier messages.{' '}
          <button className="min-h-11 underline" onClick={onLoad}>
            Retry
          </button>
        </p>
      ) : hasMore ? (
        <button className="min-h-11 underline" onClick={onLoad}>
          Load earlier messages
        </button>
      ) : hermes ? (
        <p>Heard shows the last 7 days. Open Hermes for older messages.</p>
      ) : null}
      {undecryptable > 0 ? (
        <p role="status">
          Some earlier messages cannot be decrypted on this device yet. Check device recovery in
          Settings.
        </p>
      ) : null}
    </div>
  )
}
