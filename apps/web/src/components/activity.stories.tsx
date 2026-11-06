import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardNotification } from '@heard/core'
import { activityText } from '@/lib/client/activity-text'
import { PersonRow } from './person'
import { WorkspaceLayout } from './workspace-layout'
import { AppHeader } from './app-header'
import { NotificationSettings } from './notifications-toggle'
import { DEFAULT_PUSH_PREFERENCES } from '@/lib/push-preferences'

/**
 * Activity rows with context (BLI-1725): what was commented on, reacted to or replied to, the
 * group or group chat it happened in, and a short quote of what they said. Quotes come from what
 * this device already decrypted; group chat items open the conversation in Messages.
 */
const NICE =
  'Nice one I am heading to Hugos in Manly tonight to catch up with a mate who is on the Gold Coast Ocean Ski race team.'
type Row = {
  from: string
  name: string
  n: Pick<HeardNotification, 'kind' | 'body' | 'chat' | 'postId'>
  target: string | null
  group: string | null
  ago: string
}
const ROWS: Row[] = [
  {
    from: '@ai.tilly_hargreaves:heardme.app',
    name: 'Tilly Hargreaves',
    n: {
      kind: 'reply',
      chat: true,
      postId: null,
      body: 'Excuse me, an ENTIRE team of ocean ski boys and you’re only mentioning it now? Babe, that wink has me rethinking the whole rooftop plan.',
    },
    target: NICE,
    group: 'Crew',
    ago: '1m',
  },
  {
    from: '@ai.tilly_hargreaves:heardme.app',
    name: 'Tilly Hargreaves',
    n: { kind: 'reaction', chat: true, postId: null, body: '❤️' },
    target: NICE,
    group: 'Crew',
    ago: '1m',
  },
  {
    from: '@ai.salem_silva:heardme.app',
    name: 'Salem Silva',
    n: {
      kind: 'comment',
      chat: false,
      postId: 'p1',
      body: 'Gorgeous light on the water. Is that North Steyne?',
    },
    target: 'Sunrise paddle before work',
    group: null,
    ago: '1h',
  },
  {
    from: '@ann:heardme.app',
    name: 'Ann Lee',
    n: { kind: 'comment', chat: false, postId: 'p2', body: 'Count me in for Sunday.' },
    target: 'Track day at Eastern Creek, who is in?',
    group: 'The Girls',
    ago: '2h',
  },
  {
    from: '@ai.kirra_walsh:heardme.app',
    name: 'Kirra Walsh',
    n: { kind: 'mention', chat: true, postId: null, body: '@Brad are you bringing the warmers?' },
    target: null,
    group: 'Crew',
    ago: '3h',
  },
  {
    from: '@ann:heardme.app',
    name: 'Ann Lee',
    n: { kind: 'reaction', chat: false, postId: 'p3', body: '❤️' },
    target: '',
    group: null,
    ago: '1d',
  },
]

function Activity() {
  return (
    <WorkspaceLayout
      title="Notifications"
      intro="Comments, reactions, mentions and connection requests."
      active="/notifications"
      header={<AppHeader heard={null} profile={null} operator={false} />}
    >
      <div className="max-w-3xl">
        <details className="notification-preferences mb-6 rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-4 font-medium">
            Push notifications and preferences
            <svg
              className="disclosure-chevron h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <div className="mt-3">
            <NotificationSettings
              state="on"
              preferences={DEFAULT_PUSH_PREFERENCES}
              onToggle={() => undefined}
              onChange={() => undefined}
              onRepair={() => undefined}
            />
          </div>
        </details>
        <ul
          data-testid="notifications"
          className="mt-4 divide-y divide-gray-200 dark:divide-gray-800"
        >
          {ROWS.map((row, i) => {
            const { action, snippet } = activityText(
              row.n,
              { target: row.target, group: row.group },
              { full: true },
            )
            return (
              <PersonRow
                key={i}
                heard={null}
                href={row.n.chat ? '/messages/crew' : '/home'}
                userId={row.from}
                displayName={row.name}
                action={action}
                avatarUrl={null}
                detail={snippet}
                expanded
                timestamp={1794000000000 - i * 60000}
                postTimestamp={row.n.postId ? 1793900000000 : undefined}
              >
                {i < 2 ? (
                  <span aria-label="new" className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
                ) : null}
              </PersonRow>
            )
          })}
        </ul>
      </div>
    </WorkspaceLayout>
  )
}

const meta = {
  title: 'Heard/Activity',
  component: Activity,
  parameters: { layout: 'fullscreen', nextjs: { navigation: { pathname: '/notifications' } } },
} satisfies Meta<typeof Activity>
export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const DesktopDark: Story = { globals: { viewport: { value: 'desktop' }, theme: 'dark' } }
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
export const PhoneDark: Story = { globals: { viewport: { value: 'phone' }, theme: 'dark' } }
