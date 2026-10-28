'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { roomMessages, unreadDmRoomCount } from '@heard/core'
import { conversationInvites, useHeard, useRoomsVersion } from '@/lib/client/use-heard'
import { SettingsShell } from '@/components/settings-shell'
import { SettingsSection } from '@/components/workspace-layout'
import { ConversationList } from '@/components/conversation-list'
import { PersonRow } from '@/components/person'

export default function MessagesPage() {
  const { heard, error } = useHeard()
  useRoomsVersion(heard)
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const invites = conversationInvites(heard, true)
  const dms = heard?.dms() ?? []

  async function accept(roomId: string) {
    if (!heard || busy) return
    setBusy(roomId)
    setFailure('')
    try {
      await heard.acceptDm(roomId)
      router.push(`/dm/${encodeURIComponent(roomId)}`)
    } catch {
      setFailure('Could not accept this conversation. Please try again.')
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsShell
      heard={heard}
      title="Messages"
      intro="Your private conversations, all in one place."
    >
      <Link
        href="/connections"
        className="inline-flex min-h-11 items-center self-start rounded-full border px-5"
      >
        New message
      </Link>
      {(error || failure) && <p role="alert">{error || failure}</p>}
      {!heard && !error && <p role="status">Loading conversations…</p>}
      {heard && (
        <>
          {invites.length > 0 && (
            <SettingsSection
              title="Message requests"
              description="Accept a request to open the conversation."
            >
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
            </SettingsSection>
          )}
          <SettingsSection title="Conversations">
            <ConversationList
              heard={heard}
              items={dms.map((room) => {
                const partner = heard.dmPartner(room) ?? ''
                const member = room.getMember(partner)
                return {
                  id: room.roomId,
                  unreadCount: unreadDmRoomCount(heard.matrix, room),
                  name: member?.name ?? partner,
                  userId: partner || undefined,
                  avatarMxc: member?.getMxcAvatarUrl() ?? null,
                  preview: roomMessages(room).at(-1)?.body ?? 'Say hello',
                  href: `/dm/${encodeURIComponent(room.roomId)}`,
                }
              })}
            />
          </SettingsSection>
        </>
      )}
    </SettingsShell>
  )
}
