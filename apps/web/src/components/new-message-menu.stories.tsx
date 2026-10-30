import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { Contact } from '@/lib/client/group-chat'
import { NewMessageMenu } from './new-message-menu'

/**
 * Regression for the + menu inside the desktop Messages layout: the conversation list is a narrow
 * scrolling column (`overflow-y: auto`) with + at its right edge. The menu renders in a portal
 * anchored to + and kept inside the window, so the column no longer clips it.
 */
const contacts: Contact[] = [
  { userId: '@amy:heardme.app', name: 'Amy', avatarMxc: null, isAgent: false },
  { userId: '@charles:heardme.app', name: 'Charles Farley', avatarMxc: null, isAgent: false },
  { userId: '@ai.gav:heardme.app', name: 'Gav Doyle', avatarMxc: null, isAgent: true },
  { userId: '@ai.kirra:heardme.app', name: 'Kirra Walsh', avatarMxc: null, isAgent: true },
  { userId: '@ai.salem:heardme.app', name: 'Salem Silva', avatarMxc: null, isAgent: true },
  { userId: '@ai.tilly:heardme.app', name: 'Tilly Hargreaves', avatarMxc: null, isAgent: true },
]

function InListColumn() {
  return (
    <div className="flex h-[40rem] p-4 pl-24">
      <div className="messenger-list w-40 border-r border-gray-200 pr-4 dark:border-gray-800">
        <div className="messenger-list-head">
          <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
          <NewMessageMenu
            heard={null}
            contacts={contacts}
            onNewGroup={() => {}}
            onPick={() => {}}
            defaultOpen
          />
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center text-sm text-gray-600 dark:text-gray-400">
        Select a conversation
      </div>
    </div>
  )
}

const meta = {
  title: 'Heard/New message menu',
  component: InListColumn,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof InListColumn>
export default meta
type Story = StoryObj<typeof meta>

export const InListColumnDesktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const InListColumnDesktopDark: Story = {
  globals: { viewport: { value: 'desktop' }, theme: 'dark' },
}
