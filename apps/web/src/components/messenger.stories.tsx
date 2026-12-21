import { AgentAccessCard, AgentRoleLabel } from './agent-access-summary'
import { AgentSessionCard, ManagementConnectionBadge } from './management-commands'
import { CommandPicker, CommandApprovals, CommandQuestions } from './management-commands'
import type { ManagementPhase } from '@heard/core'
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
  MessengerMobileSummary,
  MessengerPanel,
  MessengerThread,
} from './messenger-layout'
import { AgentActivityAvatar, ManagementTyping } from './management-activity'
import { Avatar } from './person'
import { ProfileSummary } from './profile-about'
import { assistantPermissionsHref } from '@/lib/assistant-links'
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
  owned = false,
  onClose = () => {},
}: {
  person: keyof typeof PEOPLE
  owned?: boolean
  onClose?: () => void
}) {
  const p = PEOPLE[person]
  return (
    <ProfilePanelFrame
      onClose={onClose}
      focusKey={p.userId}
      settingsHref={person === 'agent' && owned ? assistantPermissionsHref(p.userId) : undefined}
    >
      <ProfileSummary
        name={p.name}
        userId={p.userId}
        heading="h3"
        href={`/u/${p.userId.slice(1).split(':')[0]}`}
        bio={p.bio}
        avatar={<Avatar heard={null} mxc={null} name={p.name} size={72} />}
      />
      <AgentInterests interests={p.interests} />
      {person === 'agent' ? (
        <div className="pt-4">
          <ProvenanceText managerName="Brad Down" runtime="Grok Bot" />
        </div>
      ) : null}
      {person === 'agent' && <AgentAccessCard role="social" privateChat={false} collapsible />}
    </ProfilePanelFrame>
  )
}

function Conversation({
  panel,
  view,
  working = false,
  connection,
}: {
  panel: boolean
  view: 'list' | 'chat'
  working?: boolean
  connection?: 'online' | 'offline' | 'unknown'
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
            </a>
          }
          conversationAvatar={
            <button
              className="mobile-conversation-avatar profile-post-avatar"
              aria-label="Show Kirra Walsh details"
              onClick={() => setOpen(true)}
            >
              <AgentActivityAvatar active={active}>
                <Avatar heard={null} mxc={null} name="Kirra Walsh" size={40} />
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
                <path d="M19 12H5m6-6-6 6 6 6" />
              </svg>
            </a>
            <span data-testid="dm-title" className="block min-w-0 flex-1">
              <DmParticipantHeading
                heard={null}
                userId={PEOPLE.agent.userId}
                name={PEOPLE.agent.name}
                avatarUrl={null}
                onOpenProfile={() => setOpen(true)}
                profileOpen={open}
                panelId="story-profile"
                connectionStatus={
                  connection ? <ManagementConnectionBadge status={connection} /> : null
                }
              />
            </span>
          </>
        }
      >
        {connection ? (
          <MessengerMobileSummary
            role={<AgentRoleLabel role="private" privateChat />}
            connectionStatus={<ManagementConnectionBadge status={connection} />}
          />
        ) : null}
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
              <ManagementTyping phase="replying" elapsed={12} />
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

/** 1200–1439px: the panel starts closed; the participant heading opens it and is remembered. */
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

export const AgentOnline: Story = { args: { connection: 'online' } }
export const AgentOffline: Story = { args: { connection: 'offline', panel: false } }
export const AgentStatusUnavailable: Story = { args: { connection: 'unknown', panel: false } }

export const PhoneAgentOnline: Story = {
  args: { connection: 'online', panel: false },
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
      <ProfilePanelPreview person="agent" owned />
    </div>
  ),
}

export const ConnectedAgentDetails: Story = {
  render: () => (
    <div className="max-w-sm p-4">
      <AgentDetails harness="Hermes" host="Ubuntu machine" />
      <AgentSessionCard
        session={{
          id: '20261017_234752_45378c',
          model: 'grok-4.6',
          context: { used: 124000, limit: 256000 },
          dedicated: false,
          canStartFresh: true,
        }}
        onStart={async () => {}}
      />
    </div>
  ),
}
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

export const HermesHistoryLimit: Story = {
  render: () => (
    <ChatHistoryStatus
      hermes
      loading={false}
      error={false}
      hasMore={false}
      undecryptable={0}
      onLoad={() => {}}
    />
  ),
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

function CommandsFixture() {
  const [text, setText] = useState('/')
  const [response, setResponse] = useState('')
  const controls = {
    version: 1 as const,
    expiresAt: NOW + 60000,
    commands: [
      { name: 'status', description: 'Show session status' },
      { name: 'help', description: 'Command help' },
    ],
    approvals: [
      {
        id: 'prompt-1',
        generation: 7,
        description: 'Allow this operation?',
        choices: ['once', 'deny'] as ('once' | 'deny')[],
      },
    ],
  }
  return (
    <div className="mx-auto max-w-lg p-3">
      <CommandApprovals
        controls={controls}
        onRespond={async (value) => {
          setResponse(JSON.stringify(value))
        }}
      />
      <ChatComposer
        roomId="commands"
        text={text}
        sending={false}
        onChange={setText}
        onSubmit={(e) => e.preventDefault()}
        onPick={() => {}}
        commands={<CommandPicker text={text} controls={controls} onSelect={setText} />}
      />
      <output aria-label="Approval response">{response}</output>
    </div>
  )
}
export const Commands: Story = { render: () => <CommandsFixture /> }

export const AgentSessions = {
  render: () => <SessionFixture />,
}
function SessionFixture() {
  const id = 'desktop-session'
  const [reset, setReset] = useState<{ requestId: string; status: 'completed' | 'uncertain' }>()
  const [uncertain, setUncertain] = useState(false)
  const [delay, setDelay] = useState(false)
  const [waiting, setWaiting] = useState<string>()
  const [fail, setFail] = useState(false)
  const [summary, setSummary] = useState('')
  return (
    <div className="max-w-sm p-4">
      <label>
        <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
        Simulate failure
      </label>
      <label>
        <input
          type="checkbox"
          checked={uncertain}
          onChange={(e) => setUncertain(e.target.checked)}
        />
        Simulate uncertain reset
      </label>
      <label>
        <input type="checkbox" checked={delay} onChange={(e) => setDelay(e.target.checked)} />
        Delay reset acknowledgement
      </label>
      {waiting ? (
        <button
          onClick={() => {
            setReset({ requestId: waiting, status: 'completed' })
            setWaiting(undefined)
          }}
        >
          Finish pending reset
        </button>
      ) : null}
      <AgentSessionCard
        session={{
          id,
          model: 'Session model',
          dedicated: id !== 'desktop-session',
          canStartFresh: true,
          resetMode: 'in_place',
          reset,
        }}
        onStart={async (_id, text) => {
          if (fail) throw new Error('offline')
          setSummary(text)
          const requestId = `$reset-${Date.now()}`
          if (delay) setWaiting(requestId)
          else setReset({ requestId, status: uncertain ? 'uncertain' : 'completed' })
          return requestId
        }}
      />
      <output aria-label="Submitted summary">{summary}</output>
    </div>
  )
}

export const AgentQuestions: Story = { render: () => <QuestionsFixture /> }
function QuestionsFixture() {
  const [response, setResponse] = useState('')
  const [fail, setFail] = useState(false)
  return (
    <div className="mx-auto max-w-xl p-3">
      <label>
        <input type="checkbox" checked={fail} onChange={(e) => setFail(e.target.checked)} />
        Simulate failure
      </label>
      <CommandQuestions
        controls={{
          version: 1,
          expiresAt: NOW + 60000,
          session: { id: 'session', dedicated: true, canStartFresh: true },
          commands: [],
          approvals: [],
          questions: [
            {
              id: 'single',
              generation: 2,
              question: 'Which destination should I use?',
              choices: ['External drive', 'Local folder'],
              multiSelect: false,
            },
            {
              id: 'multi',
              generation: 2,
              question: 'Which folders should I copy?',
              choices: ['Photos', 'Documents'],
              multiSelect: true,
            },
            {
              id: 'free',
              generation: 2,
              question: 'What should I name the backup?',
              choices: [],
              multiSelect: false,
            },
          ],
        }}
        onRespond={async (value) => {
          if (fail) throw new Error('Unavailable')
          setResponse(JSON.stringify(value))
        }}
      />
      <output className="block break-all" aria-label="Question response">
        {response}
      </output>
    </div>
  )
}
