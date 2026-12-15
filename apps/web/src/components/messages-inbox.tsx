'use client'

import { useHarnessDirectory } from '@/lib/client/use-harness-directory'
import { conversationAgentRole, pairedPhotoSource } from '@/lib/client/agent-role'
import { SessionConnectionError } from './session-connection-error'
import { ConversationsSkeleton } from '@/components/feed-loading'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  contactDisplayName,
  acceptGroupChat,
  groupChats,
  inviterOf,
  isAgentUserId,
  isPersonaUserId,
  roomMessages,
  unreadDmRoomCount,
  unreadGroupChatCount,
  type HeardClient,
} from '@heard/core'
import { conversationInvites, groupChatInvites } from '@/lib/client/use-heard'
import { messagesHref } from '@/lib/client/messenger'
import { messageContacts, startGroupChat } from '@/lib/client/group-chat'
import { ConversationList, sortConversations, type ConversationItem } from './conversation-list'
import { GroupAvatar, type GroupAvatarMember } from './group-avatar'
import { NewGroupDialog } from './new-group-dialog'
import { NewMessageMenu } from './new-message-menu'
import { PersonRow } from './person'

type Room = ReturnType<HeardClient['dms']>[number]

/** Other joined and invited members of a group chat, people before agents. */
export function groupChatOthers(room: Room, me: string): GroupAvatarMember[] {
  return room
    .getMembers()
    .filter((m) => m.userId !== me && (m.membership === 'join' || m.membership === 'invite'))
    .map((m) => ({ userId: m.userId, name: m.name || m.userId }))
    .sort((a, b) => Number(isAgentUserId(a.userId)) - Number(isAgentUserId(b.userId)))
}

function groupChatItem(heard: HeardClient, room: Room): ConversationItem {
  const messages = roomMessages(room)
  const last = messages.at(-1)
  const sender =
    last && (last.sender === heard.userId ? 'You' : (room.getMember(last.sender)?.name ?? ''))
  return {
    id: room.roomId,
    unreadCount: unreadGroupChatCount(heard.matrix, room, messages),
    name: room.name || 'Group',
    avatarMxc: room.getMxcAvatarUrl() ?? null,
    preview: last ? `${sender ? `${sender}: ` : ''}${last.body}` : 'Open conversation',
    href: messagesHref(room.roomId),
    ts: last?.ts,
    group: { members: groupChatOthers(room, heard.userId) },
  }
}

/**
 * DMs and Messages group chats (Groups-area groups stay under Groups), newest activity first,
 * from memory: no network. Conversations with people you have blocked leave the list, as their
 * invites already do.
 */
export function dmConversationItems(
  heard: HeardClient,
  reports?: ReturnType<typeof useHarnessDirectory>,
): ConversationItem[] {
  return sortConversations([
    ...groupChats(heard.matrix).map((room) => groupChatItem(heard, room)),
    ...heard.dms().flatMap((room) => {
      const partner = heard.dmPartner(room) ?? ''
      if (partner && heard.matrix.isUserIgnored(partner)) return []
      const member = room.getMember(partner)
      const messages = roomMessages(room)
      const last = messages.at(-1)
      const agent = partner ? conversationAgentRole(heard, room.roomId, partner) : undefined
      const photoUserId = pairedPhotoSource(heard, partner, agent?.privateChat, reports)
      const item: ConversationItem = {
        id: room.roomId,
        unreadCount: unreadDmRoomCount(heard.matrix, room, messages),
        name: partner
          ? contactDisplayName(heard.matrix, partner, member?.name)
          : member?.name || 'Conversation',
        userId: partner || undefined,
        photoUserId,
        avatarMxc: member?.getMxcAvatarUrl() ?? null,
        preview: last?.body ?? 'Open conversation',
        href: messagesHref(room.roomId),
        agentRole: agent?.role,
        directChat: agent?.privateChat,
        isAgent: !!partner && (isPersonaUserId(partner) || isAgentUserId(partner)),
        ts: last?.ts,
      }
      return [item]
    }),
  ])
}

/** The left column: title, message requests and conversations. Creation lives in the header. */
export function MessagesInbox({
  heard,
  error,
  selectedId,
}: {
  heard: HeardClient | null
  error: string | null
  selectedId: string | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const reports = useHarnessDirectory(heard)
  const invites = conversationInvites(heard, true)
  const chatInvites = groupChatInvites(heard)
  async function accept(roomId: string, group = false) {
    if (!heard || busy) return
    setBusy(roomId)
    setFailure('')
    try {
      if (group) await acceptGroupChat(heard.matrix, roomId)
      else await heard.acceptDm(roomId)
      router.push(messagesHref(roomId))
    } catch {
      setFailure('Could not accept this conversation. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="messenger-list-inner">
      <div className="messenger-list-head">
        <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
      </div>
      {error ? (
        <SessionConnectionError message={error} showSettings />
      ) : (
        failure && (
          <p role="alert" className="text-sm text-red-600">
            {failure}
          </p>
        )
      )}
      {!heard && !error && <ConversationsSkeleton />}
      {heard && invites.length + chatInvites.length > 0 && (
        <section aria-labelledby="message-requests" className="messenger-requests">
          <h2 id="message-requests" className="text-sm font-semibold">
            Message requests
          </h2>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Accept a request to open the conversation.
          </p>
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
            {chatInvites.map((room) => {
              const inviter = inviterOf(room, heard.userId) ?? ''
              const inviterName = room.getMember(inviter)?.name ?? inviter
              return (
                <li
                  key={room.roomId}
                  data-testid="group-chat-invite"
                  className="flex min-h-16 items-center gap-3 py-2"
                >
                  <GroupAvatar
                    heard={heard}
                    mxc={room.getMxcAvatarUrl() ?? null}
                    name={room.name || 'Group'}
                    size={40}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{room.name || 'Group'}</span>
                    <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
                      {inviterName} added you to this group
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void accept(room.roomId, true)}
                    className="min-h-11 shrink-0 rounded-full border px-4 disabled:opacity-50"
                  >
                    {busy === room.roomId ? 'Joining…' : 'Join'}
                  </button>
                </li>
              )
            })}
            {invites.map((room) => {
              const inviter = room.getDMInviter() ?? ''
              return (
                <PersonRow
                  key={room.roomId}
                  heard={heard}
                  userId={inviter}
                  displayName={room.getMember(inviter)?.name ?? null}
                  avatarUrl={room.getMember(inviter)?.getMxcAvatarUrl() ?? null}
                >
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void accept(room.roomId)}
                    className="min-h-11 shrink-0 rounded-full border px-4 disabled:opacity-50"
                  >
                    {busy === room.roomId ? 'Accepting…' : 'Accept'}
                  </button>
                </PersonRow>
              )
            })}
          </ul>
        </section>
      )}
      {heard && (
        <section aria-labelledby="conversations-heading">
          <h2 id="conversations-heading" className="sr-only">
            Conversations
          </h2>
          <ConversationList
            heard={heard}
            items={dmConversationItems(heard, reports)}
            selectedId={selectedId}
          />
        </section>
      )}
    </div>
  )
}

/** Shared inbox/chat header action; the list no longer needs a duplicate create button. */
export function MessageCreateAction({ heard }: { heard: HeardClient | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const [creating, setCreating] = useState(false)
  const contacts = heard ? messageContacts(heard) : []

  async function openDm(userId: string) {
    if (!heard || busy) return
    setBusy(userId)
    setFailure('')
    try {
      const roomId = heard.findDm(userId)?.roomId ?? (await heard.ensureDm(userId))
      router.push(messagesHref(roomId))
    } catch {
      setFailure('Could not open a conversation. Try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <NewMessageMenu
        triggerClassName="profile-post-action"
        heard={heard}
        contacts={contacts}
        busyUserId={busy}
        onNewGroup={() => setCreating(true)}
        onPick={(userId) => void openDm(userId)}
      />
      {creating && heard && (
        <NewGroupDialog
          heard={heard}
          contacts={contacts}
          onClose={() => setCreating(false)}
          onCreate={async (input) => {
            let roomId: string
            try {
              roomId = await startGroupChat(heard, input)
            } catch (error) {
              throw new Error(
                error instanceof Error && /up to|under 10 MB/.test(error.message)
                  ? error.message
                  : 'Could not create the group. Try again.',
              )
            }
            setCreating(false)
            router.push(messagesHref(roomId))
          }}
        />
      )}

      {failure && (
        <p role="alert" className="message-create-error">
          {failure}
        </p>
      )}
    </>
  )
}
