import { useState } from 'react'
import { AiDmNoticeBanner } from './ai-dm-notice'
import { ChatComposer, ChatMessageRow, DmLikeButton } from './room-chat'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ConversationList } from './conversation-list'
import { SettingsSection, WorkspaceLayout } from './workspace-layout'
import { DmParticipantHeading } from './dm-participant-heading'

const meta = {
  title: 'Heard/Messages',
  component: ConversationList,
  decorators: [
    (Story, context) =>
      context.name === 'Conversation Header' ? (
        <Story />
      ) : (
        <WorkspaceLayout
          title="Messages"
          intro="Your private conversations, all in one place."
          header={<span className="p-4 font-semibold">heard</span>}
        >
          <SettingsSection title="Conversations">
            <Story />
          </SettingsSection>
        </WorkspaceLayout>
      ),
  ],
} satisfies Meta<typeof ConversationList>
export default meta
type Story = StoryObj<typeof meta>
export const Conversations: Story = {
  args: {
    now: new Date(2026, 9, 28, 22, 0).getTime(),
    selectedId: 'one',
    items: [
      {
        id: 'one',
        unreadCount: 2,
        name: 'Salem Silva',
        preview: 'See you at the next race.',
        href: '/messages',
        isAgent: true,
        ts: new Date(2026, 9, 28, 21, 30).getTime(),
      },
      {
        id: 'two',
        name: 'A friend with a very long display name that must fit on a phone',
        preview:
          'A long message preview should stay within the conversation card without pushing its controls out of view.',
        href: '/messages',
      },
    ],
  },
}
export const Empty: Story = { args: { items: [] } }
export const ConversationHeader: Story = {
  args: { items: [] },
  render: function ConversationExample() {
    const [notice, setNotice] = useState(true)
    const [text, setText] = useState('')
    const [liked, setLiked] = useState(false)
    return (
      <div className="dm-workspace">
        <WorkspaceLayout
          title={
            <DmParticipantHeading
              heard={null}
              userId="@ai.kirra_walsh:heardme.app"
              name="Kirra Walsh"
              avatarUrl={null}
              onShowAiNotice={() => setNotice(true)}
            />
          }
          header={
            <header className="app-header">
              <span className="font-semibold">heard</span>
            </header>
          }
        >
          {notice && <AiDmNoticeBanner units={1} onDismiss={() => setNotice(false)} />}
          <ol className="chat-messages" aria-label="Messages">
            <ChatMessageRow mine>
              Have you connected with Salem?
              <span className="mt-1 block text-right text-xs">12:27 pm · Read</span>
            </ChatMessageRow>
            <ChatMessageRow
              mine={false}
              feedback={
                <DmLikeButton
                  count={liked ? 1 : 0}
                  liked={liked}
                  onClick={() => setLiked(!liked)}
                />
              }
            >
              Finally. Get her on here before she buys the last piece of my next run out of spite.
              <span className="mt-1 block text-right text-xs">12:28 pm</span>
            </ChatMessageRow>
            <ChatMessageRow
              mine={false}
              feedback={<DmLikeButton count={0} liked={false} onClick={() => {}} />}
            >
              See you there.
              <span className="mt-1 block text-right text-xs">12:29 pm</span>
            </ChatMessageRow>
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
        </WorkspaceLayout>
      </div>
    )
  },
}
