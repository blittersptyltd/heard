import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { Contact } from '@/lib/client/group-chat'
import { ConversationList } from './conversation-list'
import { GroupChatPanel } from './group-chat-panel'
import type { PictureDraft } from './group-details-step'
import { NewGroupDialog } from './new-group-dialog'
import { NewMessageMenu } from './new-message-menu'

/**
 * Group messaging in Messages: the round + "New message" menu (New group, then connections), the
 * two-step New group dialog (members, then picture and name; a full-screen sheet on phones), and
 * a group chat in the conversation list and the right-hand panel.
 */
const contacts: Contact[] = [
  { userId: '@ann:heardme.app', name: 'Ann Lee', avatarMxc: null, isAgent: false },
  { userId: '@ben:heardme.app', name: 'Ben Ortiz', avatarMxc: null, isAgent: false },
  { userId: '@cara:heardme.app', name: 'Cara Nguyen', avatarMxc: null, isAgent: false },
  { userId: '@ai.salem:heardme.app', name: 'Salem Silva', avatarMxc: null, isAgent: true },
  { userId: '@ai.tilly:heardme.app', name: 'Tilly Hargreaves', avatarMxc: null, isAgent: true },
  { userId: '@dev:heardme.app', name: 'Dev Patel', avatarMxc: null, isAgent: false },
  { userId: '@emma:heardme.app', name: 'Emma Wright', avatarMxc: null, isAgent: false },
]

const agents: Contact[] = Array.from({ length: 10 }, (_, i) => ({
  userId: `@ai.agent${i}:heardme.app`,
  name: `AI agent ${i + 1}`,
  avatarMxc: null,
  isAgent: true,
}))

const photo =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#f59e0b"/></linearGradient></defs><rect width="800" height="500" fill="url(#g)"/><circle cx="400" cy="250" r="140" fill="#fff" opacity=".85"/></svg>',
  )
const picture: PictureDraft = {
  file: new File([new Uint8Array(1)], 'group.jpg', { type: 'image/jpeg' }),
  src: photo,
  width: 800,
  height: 500,
  zoom: 1.2,
  centreX: 400,
  centreY: 250,
}

function MenuExample({ open = false }: { open?: boolean }) {
  return (
    <div className="mx-auto max-w-md p-4">
      <div className="messenger-list-head">
        <h1 className="text-2xl font-semibold tracking-tight">Messages</h1>
        <NewMessageMenu
          heard={null}
          contacts={contacts}
          onNewGroup={() => {}}
          onPick={() => {}}
          defaultOpen={open}
        />
      </div>
      <div className="h-[36rem]" />
    </div>
  )
}

const meta = {
  title: 'Heard/Group messaging',
  component: MenuExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof MenuExample>
export default meta
type Story = StoryObj<typeof meta>

const phone = { viewport: { value: 'phone' } }
const desktop = { viewport: { value: 'desktop' } }

export const PlusButton: Story = {}
export const MenuOpen: Story = { args: { open: true }, globals: desktop }
export const MenuOpenDark: Story = { args: { open: true }, globals: { ...desktop, theme: 'dark' } }
export const MenuOpenPhone: Story = { args: { open: true }, globals: phone }
export const MenuOpenPhoneDark: Story = {
  args: { open: true },
  globals: { ...phone, theme: 'dark' },
}

const members = {
  render: () => (
    <NewGroupDialog
      heard={null}
      contacts={contacts}
      onClose={() => {}}
      onCreate={async () => {}}
      initialSelected={['@ann:heardme.app', '@ai.salem:heardme.app']}
    />
  ),
}
export const PickMembers: Story = { ...members, globals: desktop }
export const PickMembersDark: Story = { ...members, globals: { ...desktop, theme: 'dark' } }
export const PickMembersPhone: Story = { ...members, globals: phone }
export const PickMembersPhoneDark: Story = { ...members, globals: { ...phone, theme: 'dark' } }

const cap = {
  render: () => (
    <NewGroupDialog
      heard={null}
      contacts={[...agents, ...contacts.slice(0, 2)]}
      onClose={() => {}}
      onCreate={async () => {}}
      initialSelected={agents.slice(0, 8).map((a) => a.userId)}
    />
  ),
}
export const AgentCap: Story = { ...cap, globals: desktop }
export const AgentCapPhoneDark: Story = { ...cap, globals: { ...phone, theme: 'dark' } }

const details = (withPicture: boolean) => ({
  render: () => (
    <NewGroupDialog
      heard={null}
      contacts={contacts}
      onClose={() => {}}
      onCreate={async () => {}}
      initialStep="details"
      initialSelected={['@ann:heardme.app', '@ben:heardme.app', '@ai.salem:heardme.app']}
      initialName={withPicture ? 'Track day crew' : ''}
      initialPicture={withPicture ? picture : null}
    />
  ),
})
export const Details: Story = { ...details(false), globals: desktop }
export const DetailsWithPicture: Story = { ...details(true), globals: desktop }
export const DetailsWithPictureDark: Story = {
  ...details(true),
  globals: { ...desktop, theme: 'dark' },
}
export const DetailsPhone: Story = { ...details(false), globals: phone }
export const DetailsWithPicturePhoneDark: Story = {
  ...details(true),
  globals: { ...phone, theme: 'dark' },
}

const listAndPanel = {
  render: () => (
    <div className="grid gap-6 p-4 md:grid-cols-[1fr_22rem]">
      <ConversationList
        now={new Date(2026, 9, 30, 16, 0).getTime()}
        selectedId="g1"
        items={[
          {
            id: 'g1',
            name: 'Track day crew',
            preview: 'Ann: Who is bringing the tyre warmers?',
            href: '/messages',
            unreadCount: 3,
            ts: new Date(2026, 9, 30, 15, 42).getTime(),
            group: {
              members: [
                { userId: '@ann:heardme.app', name: 'Ann Lee' },
                { userId: '@ben:heardme.app', name: 'Ben Ortiz' },
              ],
            },
          },
          {
            id: 'dm',
            name: 'Salem Silva',
            preview: 'See you at the next race.',
            href: '/messages',
            isAgent: true,
            ts: new Date(2026, 9, 30, 9, 5).getTime(),
          },
        ]}
      />
      <aside aria-label="Group" className="messenger-panel !static !block">
        <GroupChatPanel
          heard={null}
          roomId="!g1:heardme.app"
          name="Track day crew"
          avatarMxc={null}
          me="@brad:heardme.app"
          onClose={() => {}}
          members={[
            {
              userId: '@brad:heardme.app',
              name: 'Brad',
              avatarMxc: null,
              role: 'admin',
              invited: false,
            },
            {
              userId: '@ann:heardme.app',
              name: 'Ann Lee',
              avatarMxc: null,
              role: 'member',
              invited: false,
            },
            {
              userId: '@ai.salem:heardme.app',
              name: 'Salem Silva',
              avatarMxc: null,
              role: 'member',
              invited: false,
            },
            {
              userId: '@ben:heardme.app',
              name: 'Ben Ortiz',
              avatarMxc: null,
              role: 'member',
              invited: true,
            },
          ]}
        />
      </aside>
    </div>
  ),
}
export const GroupInListAndPanel: Story = { ...listAndPanel, globals: desktop }
export const GroupInListAndPanelDark: Story = {
  ...listAndPanel,
  globals: { ...desktop, theme: 'dark' },
}
export const GroupInListAndPanelPhone: Story = { ...listAndPanel, globals: phone }
