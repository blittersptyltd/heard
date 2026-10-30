import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import type { HeardNotification } from '@heard/core'
import { activityText } from '@/lib/client/activity-text'
import { PersonRow } from './person'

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
    <div className="mx-auto max-w-2xl p-4">
      <h1 className="text-2xl font-semibold">Activity</h1>
      <ul
        data-testid="notifications"
        className="mt-4 divide-y divide-gray-200 dark:divide-gray-800"
      >
        {ROWS.map((row, i) => {
          const { action, snippet } = activityText(row.n, { target: row.target, group: row.group })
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
            >
              <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{row.ago}</span>
              {i < 2 ? (
                <span aria-label="new" className="h-2 w-2 shrink-0 rounded-full bg-blue-600" />
              ) : null}
            </PersonRow>
          )
        })}
      </ul>
    </div>
  )
}

const meta = { title: 'Heard/Activity', component: Activity } satisfies Meta<typeof Activity>
export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = { globals: { viewport: { value: 'desktop' } } }
export const DesktopDark: Story = { globals: { viewport: { value: 'desktop' }, theme: 'dark' } }
export const Phone: Story = { globals: { viewport: { value: 'phone' } } }
export const PhoneDark: Story = { globals: { viewport: { value: 'phone' }, theme: 'dark' } }
