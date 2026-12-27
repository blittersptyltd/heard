import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardClient } from '@heard/core'
import { RemotePerson } from './fediverse-following'
import { RemoteCard } from './remote-card'

function fixture(fail = false) {
  const settings = new Map<string, unknown>()
  return {
    matrix: {
      getAccessToken: () => 'fixture-token',
      getAccountData: (key: string) => ({ getContent: () => settings.get(key) }),
      setAccountData: async (key: string, value: unknown) => {
        if (fail) throw new Error('Unavailable')
        settings.set(key, value)
      },
    },
  } as unknown as HeardClient
}

const meta = {
  title: 'Heard/Find people',
  component: RemotePerson,
  decorators: [
    (Story) => (
      <ul className="mx-auto max-w-[44rem] p-4">
        <Story />
      </ul>
    ),
  ],
  args: {
    heard: fixture(),
    account: {
      actor: 'https://town.example/users/river',
      handle: 'river@town.example',
      name: 'River Green',
      subscription: null,
    },
  },
} satisfies Meta<typeof RemotePerson>
export default meta
type Story = StoryObj<typeof meta>
export const Result: Story = {}
export const Following: Story = {
  globals: { theme: 'dark', viewport: { value: 'phone' } },
  args: {
    account: {
      ...meta.args.account,
      subscription: {
        actor: meta.args.account.actor,
        handle: meta.args.account.handle,
        state: 'accepted',
        id: 'fixture',
      },
    },
  },
}

export const SaveFailed: Story = { args: { ...Following.args, heard: fixture(true) } }

export const Repost: Story = {
  render: ({ heard, account }) => (
    <li className="max-w-sm">
      <RemoteCard
        heard={heard}
        remote={{
          author: 'https://social.example/users/avery',
          href: 'https://social.example/@avery/47',
          subscription: 'fixture',
          photos: [],
          repostedBy: { actor: account.actor, handle: account.handle },
        }}
        activity="https://town.example/boosts/24"
        time="10m"
        body="An afternoon by the harbour."
        audience={null}
      />
    </li>
  ),
}

export const RepostSaveFailed: Story = {
  ...Repost,
  globals: { theme: 'dark' },
  args: {
    heard: fixture(true),
    account: { ...meta.args.account, handle: 'river.green@a-very-long-community-server.example' },
  },
}
