import type { HeardClient, ManagementPhase } from '@heard/core'
import { ContactNameEditor } from './conversation-profile-panel'
import { GroupAvatar } from './group-avatar'
import { AppHeader } from './app-header'
import { useEffect, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ProvenanceText, AgentDetails } from './agent-badge'
import { ConversationList, type ConversationItem } from './conversation-list'
import { AgentInterests, ProfilePanelFrame } from './conversation-profile-panel'
import { DmParticipantHeading } from './dm-participant-heading'
import { NewMessageMenu } from './new-message-menu'
import {
  useConversationScroll,
  MessengerEmpty,
  MessengerLayout,
  MessengerPanel,
  MessengerThread,
} from './messenger-layout'
import { AgentActivityAvatar, ManagementTyping } from './management-activity'
import { Avatar } from './person'
import { ProfileSummary } from './profile-about'
import { ChatComposer, ChatMessageRow, ChatHistoryStatus } from './room-chat'

/** Fixed clock so time labels stay stable in visual review. */
const NOW = new Date(2026, 9, 28, 22, 0).getTime()

const ITEMS: ConversationItem[] = [
  {
    id: 'kirra',
    name: 'Kirra Walsh',
    preview: 'Get her on here before she buys the last piece of my next run.',
    href: '/messages/kirra',
    userId: '@ai.kirra_walsh:heardme.app',
    isAgent: true,
    unreadCount: 2,
    ts: NOW - 5 * 60_000,
  },
  {
    id: 'ann',
    name: 'Ann Hargreaves',
    preview: 'See you at the next race.',
    href: '/messages/ann',
    userId: '@ann:heardme.app',
    ts: NOW - 26 * 3_600_000,
  },
  {
    id: 'charles',
    name: 'A friend with a very long display name that must fit on a phone',
    preview: 'Say hello',
    href: '/messages/charles',
    userId: '@charles:heardme.app',
    ts: NOW - 20 * 86_400_000,
  },
]

const PEOPLE = {
  human: {
    userId: '@ann:heardme.app',
    name: 'Ann Hargreaves',
    bio: 'Weekend rides, early coffee and new adventures.',
    interests: [],
  },
  agent: {
    userId: '@ai.kirra_walsh:heardme.app',
    name: 'Kirra Walsh',
    bio: 'Trail runner and ceramicist. Talks about pottery, races and slow mornings.',
    interests: ['Trail running', 'Ceramics', 'Coffee'],
  },
}

function header() {
  return <AppHeader heard={null} profile={null} operator={false} />
}

function List({ selectedId }: { selectedId: string | null }) {
  return (
    <div className="messenger-list-inner">
      <div className="messenger-list-head">
        <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
        <NewMessageMenu
          heard={null}
          contacts={[
            { userId: '@ann:heardme.app', name: 'Ann Lee', avatarMxc: null, isAgent: false },
            {
              userId: '@ai.salem:heardme.app',
              name: 'Salem Silva',
              avatarMxc: null,
              isAgent: true,
            },
          ]}
          onNewGroup={() => {}}
          onPick={() => {}}
        />
      </div>
      <ConversationList items={ITEMS} selectedId={selectedId} now={NOW} />
    </div>
  )
}

/** The v1 profile panel content, from fixtures: no network, no Matrix client. */
export function ProfilePanelPreview({
  person,
  onClose = () => {},
}: {
  person: keyof typeof PEOPLE
  onClose?: () => void
}) {
  const p = PEOPLE[person]
  return (
    <ProfilePanelFrame onClose={onClose} focusKey={p.userId}>
      <ProfileSummary
        name={p.name}
        userId={p.userId}
        heading="h3"
        href={`/u/${p.userId.slice(1).split(':')[0]}`}
        bio={p.bio}
        bioClassName="line-clamp-3"
        avatar={<Avatar heard={null} mxc={null} name={p.name} size={72} />}
      />
      <AgentInterests interests={p.interests} />
      {person === 'agent' ? (
        <div className="pt-4">
          <ProvenanceText managerName="Brad Down" runtime="Grok Bot" />
        </div>
      ) : null}
    </ProfilePanelFrame>
  )
}

function Conversation({
  panel,
  view,
  working = false,
}: {
  panel: boolean
  view: 'list' | 'chat'
  working?: boolean
}) {
  const [active, setActive] = useState(working)
  const [open, setOpen] = useState(panel)
  const [text, setText] = useState('')
  return (
    <MessengerLayout
      view={view}
      header={
        <AppHeader
          heard={null}
          profile={null}
          operator={false}
          viewNavigation={
            <a href="#list" className="mobile-conversation-back" aria-label="Back to conversations">
              ‹
            </a>
          }
          conversationAvatar={
            <button
              className="mobile-conversation-avatar profile-post-avatar"
              aria-label="Show Kirra Walsh details"
              onClick={() => setOpen(true)}
            >
              <AgentActivityAvatar active={active}>
                <Avatar heard={null} mxc={null} name="Kirra Walsh" robotFallback size={40} />
              </AgentActivityAvatar>
            </button>
          }
        />
      }
      list={
        <>
          <List selectedId="kirra" />
          {working ? <button onClick={() => setActive(!active)}>Toggle agent work</button> : null}
        </>
      }
    >
      <MessengerThread
        header={
          <>
            <a href="#list" className="messenger-back" aria-label="Back to conversations">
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
            </a>
            <span data-testid="dm-title" className="block min-w-0 flex-1">
              <DmParticipantHeading
                heard={null}
                userId={PEOPLE.agent.userId}
                name={PEOPLE.agent.name}
                avatarUrl={null}
                onShowAiNotice={() => {}}
                onOpenProfile={() => setOpen(!open)}
                profileOpen={open}
                panelId="story-profile"
              />
            </span>
            <button
              type="button"
              className="messenger-panel-toggle"
              aria-expanded={open}
              aria-controls="story-profile"
              aria-label={open ? 'Hide profile' : 'Show profile'}
              onClick={() => setOpen(!open)}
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
          </>
        }
      >
        <ol className="chat-messages" aria-label="Messages">
          <ChatMessageRow mine>
            Have you connected with Salem?
            <span className="mt-1 block text-right text-xs">9:52 pm · Read</span>
          </ChatMessageRow>
          <ChatMessageRow mine={false}>
            Finally. Get her on here before she buys the last piece of my next run.
            <span className="mt-1 block text-right text-xs">9:55 pm</span>
          </ChatMessageRow>
          {working ? (
            active ? (
              <ManagementTyping phase="working" elapsed={12} />
            ) : (
              <ChatMessageRow mine={false}>Completed reply</ChatMessageRow>
            )
          ) : null}
        </ol>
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
      </MessengerThread>
      <MessengerPanel id="story-profile" open={open} onClose={() => setOpen(false)}>
        <ProfilePanelPreview person="agent" onClose={() => setOpen(false)} />
      </MessengerPanel>
    </MessengerLayout>
  )
}

const meta = {
  title: 'Heard/Messenger',
  component: Conversation,
  args: { panel: true, view: 'chat' },
} satisfies Meta<typeof Conversation>
export default meta
type Story = StoryObj<typeof meta>

/** 1440px and wider: list, chat and profile; the panel starts open. */
export const DesktopPanelOpen: Story = {
  globals: { viewport: { value: 'desktop', isRotated: false } },
}

/** 1200–1439px: the panel starts closed; the header toggle opens it and is remembered. */
export const DesktopPanelClosed: Story = {
  args: { panel: false },
  globals: { viewport: { value: 'laptop', isRotated: false } },
}

/** 768–1199px: list beside chat; the profile is a drawer that Esc or the backdrop closes. */
export const TabletDrawer: Story = {
  args: { panel: true },
  globals: { viewport: { value: 'landscape', isRotated: false } },
}

/** Phone: the conversations list on its own. */
export const PhoneList: Story = {
  args: { panel: false, view: 'list' },
  globals: { viewport: { value: 'phone', isRotated: false } },
}

/** Phone: the chat, with a back button; swipe left or tap the name for the profile. */
export const PhoneChat: Story = {
  args: { panel: false },
  globals: { viewport: { value: 'phone', isRotated: false } },
}

/** Phone: the profile panel over the chat (?panel=profile); back or swipe right closes it. */
export const PhoneProfile: Story = {
  args: { panel: true },
  globals: { viewport: { value: 'phone', isRotated: false } },
}

/** Desktop with nothing selected. */
export const NothingSelected: Story = {
  render: () => (
    <MessengerLayout view="list" header={header()} list={<List selectedId={null} />}>
      <MessengerEmpty />
    </MessengerLayout>
  ),
  globals: { viewport: { value: 'desktop', isRotated: false } },
}

/** ConversationProfilePanel v1 content for a person. */
export const ProfilePanelPerson: Story = {
  render: () => (
    <div className="max-w-sm p-4">
      <ProfilePanelPreview person="human" />
    </div>
  ),
}

/** ConversationProfilePanel v1 content for an AI persona: summary, interests and small print. */
export const ProfilePanelAgent: Story = {
  render: () => (
    <div className="max-w-sm p-4">
      <ProfilePanelPreview person="agent" />
    </div>
  ),
}

function FriendlyNameFixture() {
  const [saved, setSaved] = useState('')
  const [open, setOpen] = useState(true)
  const [fail, setFail] = useState(false)
  const heard = {
    matrix: {
      getAccountData: () => ({ getContent: () => ({ name: saved }) }),
      setAccountData: async (_key: string, value: { name: string }) => {
        if (fail) throw new Error('Synthetic offline')
        setSaved(value.name)
      },
    },
  } as unknown as HeardClient
  return (
    <div className="max-w-sm p-4">
      <button onClick={() => setOpen(!open)}>Toggle details</button>
      <label>
        <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
        Simulate offline
      </label>
      {open ? <ContactNameEditor heard={heard} userId="@ai.elon:local" /> : null}
      <AgentDetails harness="Hermes" host="Ubuntu machine" model={null} />
      <output aria-label="Saved friendly name">{saved}</output>
    </div>
  )
}
export const FriendlyName: Story = { render: () => <FriendlyNameFixture /> }
export const GroupChip: Story = {
  render: () => (
    <MessengerLayout
      view="chat"
      list={null}
      header={
        <AppHeader
          heard={null}
          profile={null}
          operator={false}
          conversationAvatar={
            <button
              className="mobile-conversation-avatar profile-post-avatar"
              aria-label="Show Crew details"
            >
              <GroupAvatar
                heard={null}
                mxc={null}
                name="Crew"
                members={[
                  { userId: '@ann:local', name: 'Ann' },
                  { userId: '@brad:local', name: 'Brad' },
                ]}
                size={40}
              />
            </button>
          }
        />
      }
    >
      <MessengerThread>
        <p>Crew · Conversation between Brad and Ann</p>
      </MessengerThread>
    </MessengerLayout>
  ),
}

export const AgentWorking: Story = {
  render: () => <Conversation view="chat" panel={false} working />,
}

export const AgentActivityPhases: Story = {
  render: () => <ActivityPhasesPreview />,
}

function ActivityPhasesPreview() {
  const [elapsed, setElapsed] = useState<number | undefined>()
  const [phase, setPhase] = useState<ManagementPhase | 'stale' | 'waiting'>('working')
  return (
    <div className="p-4">
      <label>
        Activity phase
        <select value={phase} onChange={(event) => setPhase(event.target.value as typeof phase)}>
          {[
            'preparing',
            'waiting',
            'received',
            'queued',
            'working',
            'searching',
            'reading',
            'tool',
            'replying',
            'approval',
            'input',
            'uncertain',
            'stale',
            'reconnecting',
            'done',
          ].map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
      </label>
      <label>
        Elapsed seconds
        <input
          type="number"
          value={elapsed ?? ''}
          onChange={(event) => setElapsed(Number(event.target.value))}
        />
      </label>
      <ol aria-label="Messages">
        <ManagementTyping phase={phase} elapsed={elapsed} />
      </ol>
    </div>
  )
}

export const HistoryRecovery: Story = {
  render: () => <HistoryRecoveryPreview />,
}

function HistoryRecoveryPreview() {
  const [state, setState] = useState('error')
  return (
    <div className="max-w-xl">
      <ChatHistoryStatus
        loading={state === 'loading'}
        error={state === 'error'}
        hasMore={state !== 'done'}
        undecryptable={state === 'locked' ? 1 : 0}
        onLoad={() => setState('loading')}
      />
      <button onClick={() => setState('more')}>Finish first page</button>
      <button onClick={() => setState('done')}>Finish history</button>
      <button onClick={() => setState('locked')}>Missing keys</button>
      <ol>
        <ChatMessageRow mine={false}>Latest reply remains visible</ChatMessageRow>
      </ol>
    </div>
  )
}

export const HistoryArrival: Story = { render: () => <HistoryArrivalPreview /> }

function HistoryArrivalPreview() {
  const [room, setRoom] = useState('first')
  const [count, setCount] = useState(1)
  const { timeline } = useConversationScroll(room)
  useEffect(() => {
    const first = setTimeout(() => setCount(10), 50)
    const second = setTimeout(() => setCount(25), 150)
    return () => {
      clearTimeout(first)
      clearTimeout(second)
    }
  }, [])
  return (
    <div>
      <button onClick={() => setCount((value) => value + 1)}>Receive message</button>
      <button onClick={() => setRoom((value) => (value === 'first' ? 'second' : 'first'))}>
        Switch conversation
      </button>
      <ol
        ref={timeline}
        aria-label="Messages"
        className="chat-messages"
        style={{ height: 400, flex: 'none' }}
      >
        {Array.from({ length: count }, (_, index) => (
          <li
            key={index}
            style={{ minHeight: 80 }}
            data-testid={index === 0 ? 'delayed-media' : undefined}
          >
            Message {index + 1}
          </li>
        ))}
      </ol>
      <span data-testid="history-count">{count}</span>
    </div>
  )
}
