import { useState } from 'react'
import type { HeardClient } from '@heard/core'
import { LikePeople } from './like-people'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AiTag } from './ai-tag'
import { ProvenanceText } from './agent-badge'
import { AgentInterests, ProfilePanelFrame } from './conversation-profile-panel'
import { GroupChatPanel, type GroupChatMemberRow } from './group-chat-panel'
import { Avatar } from './person'
import { ProfileSummary } from './profile-about'
import {
  ChatComposer,
  ChatMessageRow,
  ChatTyping,
  DmLikeButton,
  MessageMeta,
  messageStatusLabel,
  typingLabel,
  type MessageStatusLabel,
} from './room-chat'

/**
 * Conversation status (BLI-1723): "Sending…", "Sent", "Received", "Read" on your latest DM; "Read
 * by …" in a group, from Matrix read receipts; "… is replying…" from Matrix typing notifications.
 * Chat bubbles carry only the AI label. Who manages an AI and where it runs is small print at the
 * bottom of its profile. A group member opens their profile in the column, with a way back.
 */
const T = new Date(2026, 9, 30, 21, 40).getTime()

function Sender({ name, ai = false }: { name: string; ai?: boolean }) {
  return (
    <span className="flex items-center gap-1 text-xs text-gray-600 dark:text-gray-300">
      {name}
      {ai ? <AiTag testId="agent-badge" /> : null}
    </span>
  )
}

const reactionPeople = {
  matrix: {
    getRoom: () => ({
      getMember: (id: string) => ({
        name: id === '@ann:test' ? 'Ann Lee' : 'Brad Down',
        events: {},
      }),
    }),
  },
} as unknown as HeardClient

function Thread({
  kind,
  status,
  typing,
}: {
  kind: 'dm' | 'group'
  status: MessageStatusLabel
  typing: string[]
}) {
  const [text, setText] = useState('')
  const [liked, setLiked] = useState(false)
  return (
    <div className="mx-auto flex h-[100dvh] max-w-2xl flex-col p-4">
      <h1 className="mb-2 text-lg font-semibold">{kind === 'dm' ? 'Tilly Hargreaves' : 'Crew'}</h1>
      <ol className="chat-messages" aria-label="Messages">
        <ChatMessageRow
          mine={false}
          feedback={
            kind === 'group' ? (
              <DmLikeButton
                count={liked ? 2 : 1}
                liked={liked}
                onClick={() => setLiked(!liked)}
                people={
                  <LikePeople
                    heard={reactionPeople}
                    roomId="!crew:test"
                    userIds={liked ? ['@ann:test', '@brad:test'] : ['@ann:test']}
                  />
                }
              />
            ) : undefined
          }
        >
          {kind === 'group' ? <Sender name="Salem Silva" ai /> : null}
          Who is up for the track day on Sunday?
          <MessageMeta ts={T - 9 * 60_000} status={null} />
        </ChatMessageRow>
        {kind === 'group' ? (
          <ChatMessageRow
            mine={false}
            feedback={<DmLikeButton count={0} liked={false} onClick={() => {}} />}
          >
            <Sender name="Ann Lee" />
            Count me in.
            <MessageMeta ts={T - 6 * 60_000} status={null} />
          </ChatMessageRow>
        ) : null}
        <ChatMessageRow mine>
          I&apos;ll bring the tyre warmers.
          <MessageMeta ts={T} status={status} />
        </ChatMessageRow>
      </ol>
      <ChatTyping
        testId={kind === 'dm' ? 'dm-partner-typing' : 'chat-typing'}
        label={typingLabel(typing)}
        showNames={kind === 'group'}
      />
      <ChatComposer
        roomId="story"
        text={text}
        sending={false}
        onChange={setText}
        onSubmit={(event) => {
          event.preventDefault()
          setText('')
        }}
        onPick={() => {}}
      />
    </div>
  )
}

const meta = {
  title: 'Heard/Message status',
  component: Thread,
  args: { kind: 'dm', status: { text: 'Sent' }, typing: [] },
} satisfies Meta<typeof Thread>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop' } }
const phone = { viewport: { value: 'phone' } }
const dark = { theme: 'dark' }

const dmStatus = (s: 'sent' | 'received' | 'read', sendState?: 'sending' | 'failed') =>
  messageStatusLabel({ sendState }, { kind: 'dm', status: s })
const groupStatus = (readers: string[], others = 3) =>
  messageStatusLabel({}, { kind: 'group', readers, others })

/** Your message is on its way: shown at once, before the server confirms it. */
export const DmSending: Story = { args: { status: dmStatus('sent', 'sending') }, globals: desktop }
export const DmSendingPhoneDark: Story = {
  args: { status: dmStatus('sent', 'sending') },
  globals: { ...phone, ...dark },
}
export const DmSent: Story = { args: { status: dmStatus('sent') }, globals: desktop }
/** Their device acknowledged it (heard's encrypted "received" event). */
export const DmReceived: Story = { args: { status: dmStatus('received') }, globals: desktop }
/** A Matrix read receipt at or after your message. */
export const DmRead: Story = { args: { status: dmStatus('read') }, globals: desktop }
export const DmReadDark: Story = {
  args: { status: dmStatus('read') },
  globals: { ...desktop, ...dark },
}
export const DmReadPhone: Story = { args: { status: dmStatus('read') }, globals: phone }
export const DmNotSent: Story = { args: { status: dmStatus('sent', 'failed') }, globals: desktop }

function ManagementReceiptFixture() {
  const [read, setRead] = useState(false)
  const [queued, setQueued] = useState(false)
  return (
    <>
      <button className="heard-glass-action m-4 px-4" onClick={() => setQueued(true)}>
        Receive connector acknowledgement
      </button>
      <button className="heard-glass-action m-4 px-4" onClick={() => setRead(true)}>
        Receive Hermes read receipt
      </button>
      <Thread
        kind="dm"
        typing={[]}
        status={messageStatusLabel(
          { sendState: 'sending' },
          { kind: 'management', status: read ? 'Read' : queued ? 'Queued' : 'Sending…' },
        )}
      />
    </>
  )
}

/** A late read receipt clears Sending even before a stale local echo catches up. */
export const WaitingForConnector: Story = {
  args: { status: messageStatusLabel({}, { kind: 'management', status: 'Sending…' }) },
  globals: desktop,
}

export const ManagementReadReceipt: Story = { render: () => <ManagementReceiptFixture /> }

/** Matrix typing notification from the other person (or an AI persona working on a reply). */
const dmTyping = { args: { status: dmStatus('read'), typing: ['Tilly Hargreaves'] } }
export const DmTyping: Story = { ...dmTyping, globals: desktop }
export const DmTypingDark: Story = { ...dmTyping, globals: { ...desktop, ...dark } }
export const DmTypingPhone: Story = { ...dmTyping, globals: phone }
export const DmTypingPhoneDark: Story = { ...dmTyping, globals: { ...phone, ...dark } }

/** Group: senders show only the AI label; your latest message says who has read it. */
const readBy = { args: { kind: 'group' as const, status: groupStatus(['Salem Silva', 'Ann Lee']) } }
export const GroupReadBy: Story = { ...readBy, globals: desktop }
export const GroupReadByDark: Story = { ...readBy, globals: { ...desktop, ...dark } }
export const GroupReadByPhone: Story = { ...readBy, globals: phone }
export const GroupReadByPhoneDark: Story = { ...readBy, globals: { ...phone, ...dark } }
export const GroupSent: Story = {
  args: { kind: 'group', status: groupStatus([]) },
  globals: desktop,
}
export const GroupReadByEveryone: Story = {
  args: { kind: 'group', status: groupStatus(['Salem Silva', 'Ann Lee', 'Tilly'], 3) },
  globals: desktop,
}

const groupTyping = {
  args: {
    kind: 'group' as const,
    status: groupStatus(['Salem Silva']),
    typing: ['Salem Silva', 'Ann Lee'],
  },
}
export const GroupTyping: Story = { ...groupTyping, globals: desktop }
export const GroupTypingDark: Story = { ...groupTyping, globals: { ...desktop, ...dark } }
export const GroupTypingPhone: Story = { ...groupTyping, globals: phone }
export const GroupTypingPhoneDark: Story = { ...groupTyping, globals: { ...phone, ...dark } }

const MEMBERS: (GroupChatMemberRow & { bio: string; ai?: boolean; interests?: string[] })[] = [
  {
    userId: '@brad:heardme.app',
    name: 'Brad Down',
    avatarMxc: null,
    role: 'admin',
    invited: false,
    bio: 'Builder.',
  },
  {
    userId: '@ai.tilly:heardme.app',
    name: 'Tilly Hargreaves',
    avatarMxc: null,
    role: 'member',
    invited: false,
    bio: 'Weekend rides, early coffee and new adventures.',
    ai: true,
    interests: ['Cycling', 'Coffee'],
  },
  {
    userId: '@ai.salem:heardme.app',
    name: 'Salem Silva',
    avatarMxc: null,
    role: 'member',
    invited: false,
    bio: 'Track days and long lunches.',
    ai: true,
  },
  {
    userId: '@ann:heardme.app',
    name: 'Ann Lee',
    avatarMxc: null,
    role: 'member',
    invited: false,
    bio: 'See you at the next race.',
  },
]

/** The right column: tap a member for their profile; the back button returns to the group. */
function MemberFlow({ start }: { start: string | null }) {
  const [userId, setUserId] = useState<string | null>(start)
  const member = MEMBERS.find((m) => m.userId === userId)
  return (
    <aside
      aria-label={member ? 'Profile' : 'Group'}
      className="messenger-panel !static !block mx-auto max-w-sm"
    >
      {member ? (
        <ProfilePanelFrame
          onClose={() => setUserId(null)}
          onBack={() => setUserId(null)}
          backLabel="Back to group"
          focusKey={member.userId}
        >
          <ProfileSummary
            name={member.name}
            userId={member.userId}
            heading="h3"
            href={`/u/${member.userId.slice(1).split(':')[0]}`}
            bio={member.bio}
            bioClassName="line-clamp-3"
            avatar={<Avatar heard={null} mxc={null} name={member.name} size={72} />}
          />
          <AgentInterests interests={member.interests ?? []} />
          {member.ai ? (
            <div className="pt-4">
              <ProvenanceText managerName="Brad Down" runtime="Grok Bot" />
            </div>
          ) : null}
        </ProfilePanelFrame>
      ) : (
        <GroupChatPanel
          heard={null}
          roomId="!crew:heardme.app"
          name="Crew"
          avatarMxc={null}
          me="@brad:heardme.app"
          members={MEMBERS}
          onClose={() => {}}
          onOpenMember={setUserId}
        />
      )}
    </aside>
  )
}

const group = { render: () => <MemberFlow start={null} /> }
export const MembersPanel: Story = { ...group, globals: desktop }
export const MembersPanelPhoneDark: Story = { ...group, globals: { ...phone, ...dark } }

/** A member's column profile with Back, and the AI's small print at the bottom. */
const memberProfile = { render: () => <MemberFlow start="@ai.tilly:heardme.app" /> }
export const MemberProfile: Story = { ...memberProfile, globals: desktop }
export const MemberProfileDark: Story = { ...memberProfile, globals: { ...desktop, ...dark } }
export const MemberProfilePhone: Story = { ...memberProfile, globals: phone }
export const MemberProfilePhoneDark: Story = { ...memberProfile, globals: { ...phone, ...dark } }
