'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { contactDisplayName, isGroupChat, isAgentUserId } from '@heard/core'
import {
  HistoryLoadingContext,
  AgentActivityAvatar,
  useManagementActivity,
} from '@/components/management-activity'
import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { conversationAgentRole, pairedPhotoSource } from '@/lib/client/agent-role'
import { Avatar } from '@/components/person'
import { GroupAvatar } from '@/components/group-avatar'
import { AppHeader } from '@/components/app-header'
import { MessageCreateAction, MessagesInbox } from '@/components/messages-inbox'
import { MessengerLayout } from '@/components/messenger-layout'
import { loadOwnProfile, type OwnProfile } from '@/lib/client/profile'
import { useHeard, useRoomsVersion } from '@/lib/client/use-heard'

/**
 * Keeps the conversation list mounted while moving between conversations, so its scroll
 * position and selection survive on tablet and desktop.
 */
export default function MessagesLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ roomId?: string }>()
  const selectedId = params.roomId ? decodeURIComponent(params.roomId) : null
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const [profile, setProfile] = useState<OwnProfile | null>(null)
  useEffect(() => {
    if (!heard) return
    let active = true
    loadOwnProfile(heard)
      .then((value) => {
        if (active) setProfile(value)
      })
      .catch(() => {
        /* The header stays usable while the profile is unavailable. */
      })
    return () => {
      active = false
    }
  }, [heard])
  const [historyState, setHistoryState] = useState<{ roomId: string; loading: boolean } | null>(
    null,
  )
  const reportHistory = useCallback(
    (roomId: string, loading: boolean) => setHistoryState({ roomId, loading }),
    [],
  )
  const historyLoading =
    !!selectedId && (historyState?.roomId !== selectedId || historyState.loading)
  const activity = useManagementActivity(heard, selectedId)
  const room = selectedId ? heard?.matrix.getRoom(selectedId) : null
  const group = room ? isGroupChat(room) : false
  const partner = room && heard && !group ? heard.dmPartner(room) : null
  const member = partner ? room?.getMember(partner) : null
  const managedChat = partner
    ? conversationAgentRole(heard, selectedId, partner)?.privateChat
    : false
  const reports = useHarnessDirectory(heard)
  const photoUserId = partner ? pairedPhotoSource(heard, partner, managedChat, reports) : undefined
  const title = group
    ? room?.name || 'Group chat'
    : partner && heard
      ? contactDisplayName(heard.matrix, partner, member?.name)
      : 'Conversation'
  return (
    <HistoryLoadingContext.Provider value={reportHistory}>
      <MessengerLayout
        view={selectedId ? 'chat' : 'list'}
        header={
          <AppHeader
            heard={heard}
            profile={profile}
            viewNavigation={
              selectedId ? (
                <Link
                  className="mobile-conversation-back"
                  href="/messages"
                  aria-label="Back to conversations"
                >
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
                    <path d="M19 12H5m6-6-6 6 6 6" />
                  </svg>
                </Link>
              ) : undefined
            }
            conversationAvatar={
              selectedId && room ? (
                <Link
                  className="mobile-conversation-avatar profile-post-avatar"
                  href={`/messages/${encodeURIComponent(selectedId)}?panel=profile`}
                  aria-label={`Show ${title} details`}
                >
                  <AgentActivityAvatar
                    label={historyLoading ? 'Loading messages' : 'Working'}
                    active={
                      (!!activity &&
                        !['approval', 'input', 'uncertain', 'stale', 'done'].includes(
                          activity.phase,
                        )) ||
                      !!(partner && isAgentUserId(partner) && (member?.typing || historyLoading))
                    }
                  >
                    {group ? (
                      <GroupAvatar
                        heard={heard}
                        mxc={room.getMxcAvatarUrl() ?? null}
                        name={title}
                        members={room
                          .getJoinedMembers()
                          .filter((m) => m.userId !== heard?.userId)
                          .map((m) => ({ userId: m.userId, name: m.name }))}
                        size={40}
                      />
                    ) : (
                      <Avatar
                        heard={heard}
                        mxc={member?.getMxcAvatarUrl() ?? null}
                        photoUserId={photoUserId ?? partner ?? undefined}
                        name={title}
                        userId={partner ?? undefined}
                        size={40}
                      />
                    )}
                  </AgentActivityAvatar>
                </Link>
              ) : undefined
            }
            postAction={<MessageCreateAction heard={heard} />}
          />
        }
        list={<MessagesInbox heard={heard} error={error} selectedId={selectedId} />}
      >
        {children}
      </MessengerLayout>
    </HistoryLoadingContext.Provider>
  )
}
