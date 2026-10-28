'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import {
  isAgentUserId,
  isPersonaUserId,
  roomMessages,
  unreadDmRoomCount,
  type HeardClient,
} from '@heard/core'
import { conversationInvites } from '@/lib/client/use-heard'
import { messagesHref } from '@/lib/client/messenger'
import { ConversationList, sortConversations, type ConversationItem } from './conversation-list'
import { PersonRow } from './person'

/**
 * DMs only (group chats stay under Groups), newest activity first, from memory: no network.
 * Conversations with people you have blocked leave the list, as their invites already do.
 */
export function dmConversationItems(heard: HeardClient): ConversationItem[] {
  return sortConversations(
    heard.dms().flatMap((room) => {
      const partner = heard.dmPartner(room) ?? ''
      if (partner && heard.matrix.isUserIgnored(partner)) return []
      const member = room.getMember(partner)
      const last = roomMessages(room).at(-1)
      const active = room.getLastActiveTimestamp()
      const item: ConversationItem = {
        id: room.roomId,
        unreadCount: unreadDmRoomCount(heard.matrix, room),
        name: member?.name ?? partner,
        userId: partner || undefined,
        avatarMxc: member?.getMxcAvatarUrl() ?? null,
        preview: last?.body ?? 'Say hello',
        href: messagesHref(room.roomId),
        isAgent: !!partner && (isPersonaUserId(partner) || isAgentUserId(partner)),
        ts: last?.ts ?? (active > 0 ? active : undefined),
      }
      return [item]
    }),
  )
}

/** The left column: title, New message, message requests and conversations. */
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
  const invites = conversationInvites(heard, true)

  async function accept(roomId: string) {
    if (!heard || busy) return
    setBusy(roomId)
    setFailure('')
    try {
      await heard.acceptDm(roomId)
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
        <Link
          href="/connections"
          className="inline-flex min-h-11 items-center rounded-full border px-4 text-sm"
        >
          New message
        </Link>
      </div>
      {(error || failure) && (
        <p role="alert" className="text-sm text-red-600">
          {error || failure}
        </p>
      )}
      {!heard && !error && <p role="status">Loading conversations…</p>}
      {heard && invites.length > 0 && (
        <section aria-labelledby="message-requests" className="messenger-requests">
          <h2 id="message-requests" className="text-sm font-semibold">
            Message requests
          </h2>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            Accept a request to open the conversation.
          </p>
          <ul className="divide-y divide-gray-200 dark:divide-gray-800">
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
            items={dmConversationItems(heard)}
            selectedId={selectedId}
          />
        </section>
      )}
    </div>
  )
}
