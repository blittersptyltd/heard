'use client'

import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  contactName,
  aiNoticeDismissed,
  dismissAiNotice,
  groupMembers,
  heardGroupState,
  isGroupChat,
  isPersonaUserId,
} from '@heard/core'
import { AiDmNotice } from '@/components/ai-dm-notice'
import { ConversationProfilePanel } from '@/components/conversation-profile-panel'
import { DmParticipantHeading } from '@/components/dm-participant-heading'
import { GroupChatHeading } from '@/components/group-chat-heading'
import { GroupChatPanel } from '@/components/group-chat-panel'
import { MessengerPanel, MessengerThread } from '@/components/messenger-layout'
import { ManagementActivityLive } from '@/components/management-activity'
import { RoomChat } from '@/components/room-chat'
import { useMediaQuery, readStored, writeStored } from '@/lib/client/media-query'
import {
  DESKTOP_QUERY,
  PANEL_PREFERENCE_KEY,
  TABLET_QUERY,
  WIDE_QUERY,
  messagesHref,
  parsePanelPreference,
  profilePanelOpen,
  type PanelPreference,
} from '@/lib/client/messenger'
import { useSwipe } from '@/lib/client/swipe'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'

const PANEL_ID = 'conversation-profile'

/** The URL's ?panel=profile is read on the client, so the conversation sits in Suspense. */
export default function ConversationPage() {
  return (
    <Suspense
      fallback={
        <MessengerThread>
          <p role="status">Connecting…</p>
        </MessengerThread>
      }
    >
      <Conversation />
    </Suspense>
  )
}

function Conversation() {
  const params = useParams<{ roomId: string }>()
  const roomId = decodeURIComponent(params.roomId)
  const search = useSearchParams()
  const urlPanel = search.get('panel') === 'profile'
  const router = useRouter()
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  // Dismissal is account data, so it holds in every chat and on every device. The header's AI
  // persona button reopens the notice for the current chat without undoing the dismissal.
  const [noticeChoice, setNoticeChoice] = useState<{ roomId: string; open: boolean } | null>(null)
  const tablet = useMediaQuery(TABLET_QUERY)
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const wide = useMediaQuery(WIDE_QUERY)
  // The panel only renders once the client has connected, after hydration, so reading
  // storage during the first render cannot cause a mismatch.
  const [preference, setPreference] = useState<PanelPreference | null>(() =>
    typeof window === 'undefined' ? null : parsePanelPreference(readStored(PANEL_PREFERENCE_KEY)),
  )
  const [drawerOpen, setDrawerOpen] = useState(urlPanel)
  const pushedPanel = useRef(false)
  const opener = useRef<HTMLElement | null>(null)

  const room = heard?.matrix.getRoom(roomId) ?? null
  const chat = room ? isGroupChat(room) : false
  // Groups-area groups open under Groups; Messages group chats stay here.
  const shared = room ? heardGroupState(room)?.kind === 'shared' && !chat : false
  useEffect(() => {
    if (shared) router.replace(`/g/${encodeURIComponent(roomId)}`)
  }, [shared, roomId, router])
  const partner = room && heard && !chat ? heard.dmPartner(room) : null
  const member = partner ? room?.getMember(partner) : null
  const title = chat
    ? room?.name || 'Group'
    : partner
      ? (heard ? contactName(heard.matrix, partner) : null) || member?.name || partner
      : 'Conversation'
  const members = chat && room ? groupMembers(room) : []
  const others = members.filter((m) => m.userId !== heard?.userId)
  const hasPanel = !!partner || chat

  const open = profilePanelOpen({ tablet, desktop, wide, urlPanel, preference, drawerOpen })
  // A group member opened from the group panel shows their column profile in its place.
  const [memberView, setMemberView] = useState<{ roomId: string; userId: string } | null>(null)
  const viewingMember =
    chat && memberView?.roomId === roomId && members.some((m) => m.userId === memberView.userId)
      ? memberView.userId
      : null

  const setOpen = useCallback(
    (next: boolean) => {
      if (!next) opener.current?.focus({ preventScroll: true })
      if (desktop) {
        const value: PanelPreference = next ? 'open' : 'closed'
        writeStored(PANEL_PREFERENCE_KEY, value)
        setPreference(value)
      } else if (tablet) {
        setDrawerOpen(next)
      } else if (next) {
        // Phones: the panel is a history entry, so system back closes it before leaving the chat.
        pushedPanel.current = true
        router.push(messagesHref(roomId, true), { scroll: false })
      } else if (pushedPanel.current) {
        pushedPanel.current = false
        router.back()
      } else {
        router.replace(messagesHref(roomId), { scroll: false })
      }
    },
    [desktop, tablet, roomId, router],
  )

  const overlay = open && !desktop
  useEffect(() => {
    if (!overlay) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (viewingMember) setMemberView(null)
      else setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [overlay, setOpen, viewingMember])

  // Phones: swipe left on the chat for the profile, right on the profile to go back.
  const thread = useRef<HTMLElement>(null)
  const panelBody = useRef<HTMLDivElement>(null)
  useSwipe(
    thread,
    'left',
    () => {
      opener.current = document.querySelector<HTMLElement>(
        '[data-testid="dm-participant"], [data-testid="group-chat-heading"]',
      )
      setOpen(true)
    },
    !tablet && !open && hasPanel,
  )
  useSwipe(
    panelBody,
    'right',
    () => (viewingMember ? setMemberView(null) : setOpen(false)),
    !tablet && open,
  )
  const closePanel = (): void => {
    setMemberView(null)
    setOpen(false)
  }
  const viewedMember = viewingMember ? members.find((m) => m.userId === viewingMember) : null

  function toggle(event: React.MouseEvent<HTMLElement>) {
    opener.current = event.currentTarget
    setOpen(!open)
  }

  return (
    <>
      <MessengerThread
        ref={thread}
        activity={
          heard &&
          room?.currentState.getStateEvents('au.heard.management', '')?.getContent()?.owner ===
            heard.userId ? (
            <ManagementActivityLive heard={heard} roomId={roomId} />
          ) : undefined
        }
        header={
          <>
            <Link href="/messages" className="messenger-back" aria-label="Back to conversations">
              <svg
                aria-hidden="true"
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m15 18-6-6 6-6" />
              </svg>
            </Link>
            <span data-testid="dm-title" className="block min-w-0 flex-1">
              {partner ? (
                <DmParticipantHeading
                  heard={heard}
                  onShowAiNotice={() => setNoticeChoice({ roomId, open: true })}
                  userId={partner}
                  name={title}
                  avatarUrl={member?.getMxcAvatarUrl() ?? null}
                  onOpenProfile={() => {
                    opener.current = document.activeElement as HTMLElement | null
                    setOpen(!open)
                  }}
                  profileOpen={open}
                  panelId={PANEL_ID}
                />
              ) : chat ? (
                <GroupChatHeading
                  heard={heard}
                  title={title}
                  avatarMxc={room?.getMxcAvatarUrl() ?? null}
                  others={others}
                  open={open}
                  panelId={PANEL_ID}
                  onToggle={(event) => {
                    opener.current = event.currentTarget
                    setOpen(!open)
                  }}
                />
              ) : (
                <span className="text-lg font-semibold">{title}</span>
              )}
            </span>
            {hasPanel ? (
              <button
                type="button"
                data-testid="profile-toggle"
                className="messenger-panel-toggle"
                aria-expanded={open}
                aria-controls={PANEL_ID}
                aria-label={
                  chat
                    ? open
                      ? 'Hide group details'
                      : 'Show group details'
                    : open
                      ? 'Hide profile'
                      : 'Show profile'
                }
                onClick={toggle}
              >
                <svg
                  aria-hidden="true"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M15 4v16" />
                </svg>
              </button>
            ) : null}
          </>
        }
      >
        {error ? (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        ) : null}
        {!heard && !error ? <p role="status">Connecting…</p> : null}
        {heard &&
          partner &&
          isPersonaUserId(partner) &&
          (noticeChoice?.roomId === roomId
            ? noticeChoice.open
            : !aiNoticeDismissed(heard.matrix)) && (
            <AiDmNotice
              key={partner}
              heard={heard}
              userId={partner}
              onDismiss={() => {
                setNoticeChoice({ roomId, open: false })
                void dismissAiNotice(heard.matrix).catch(() => {
                  // Hidden for this visit; the next dismissal retries saving it.
                })
              }}
            />
          )}
        {heard && room && !shared ? (
          <RoomChat
            key={roomId}
            heard={heard}
            roomId={roomId}
            partnerId={partner ?? undefined}
            partnerName={title}
            groupChat={chat}
            onOpenProfile={
              chat
                ? (userId) => {
                    opener.current = document.activeElement as HTMLElement | null
                    setMemberView({ roomId, userId })
                    if (!open) setOpen(true)
                  }
                : undefined
            }
          />
        ) : null}
      </MessengerThread>
      {heard && chat ? (
        <MessengerPanel
          id={PANEL_ID}
          open={open}
          onClose={closePanel}
          label={viewedMember ? 'Profile' : 'Group'}
        >
          <div ref={panelBody} className="messenger-panel-swipe">
            {viewedMember ? (
              <ConversationProfilePanel
                key={viewedMember.userId}
                heard={heard}
                roomId={roomId}
                userId={viewedMember.userId}
                name={viewedMember.displayName ?? viewedMember.userId}
                avatarUrl={viewedMember.avatarUrl}
                onClose={closePanel}
                onBack={() => setMemberView(null)}
              />
            ) : (
              <GroupChatPanel
                heard={heard}
                roomId={roomId}
                name={title}
                avatarMxc={room?.getMxcAvatarUrl() ?? null}
                me={heard.userId}
                members={members.map((m) => ({
                  userId: m.userId,
                  name: m.displayName ?? m.userId,
                  avatarMxc: m.avatarUrl,
                  role: m.role,
                  invited: m.membership === 'invite',
                }))}
                onClose={closePanel}
                onOpenMember={(userId) => setMemberView({ roomId, userId })}
              />
            )}
          </div>
        </MessengerPanel>
      ) : null}
      {heard && partner ? (
        <MessengerPanel id={PANEL_ID} open={open} onClose={() => setOpen(false)}>
          <div ref={panelBody} className="messenger-panel-swipe">
            <ConversationProfilePanel
              key={partner}
              heard={heard}
              roomId={roomId}
              userId={partner}
              name={title}
              avatarUrl={member?.getMxcAvatarUrl() ?? null}
              onClose={() => setOpen(false)}
            />
          </div>
        </MessengerPanel>
      ) : null}
    </>
  )
}
