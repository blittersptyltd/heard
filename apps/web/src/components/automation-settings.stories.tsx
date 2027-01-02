import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AutomationSettings } from './automation-settings'
import { OriginLabels, DisclosureFields } from './publication-origin'
import {
  initialPolicy,
  transition,
  refusal,
  reportReason,
  type Origin,
  type Policy,
} from '@/lib/automation'

const weather = '@agent.weather:town.example'
const heard = { ...initialPolicy('heardme.app'), approved: [weather] }
const blitters = initialPolicy('blitters.heardme.app')
const meta = {
  title: 'Server administration/AI and automation',
  component: AutomationSettings,
  parameters: { layout: 'padded' },
  args: { busy: false, save: async () => true },
} satisfies Meta<typeof AutomationSettings>
export default meta
type Story = StoryObj<typeof meta>
export const Primary: Story = { args: { policy: heard } }
export const Blitters: Story = { args: { policy: blitters } }
export const AllowAll: Story = { args: { policy: { ...heard, automation: 'all' } } }
export const Paused: Story = { args: { policy: { ...heard, paused: true } } }
export const Disclosure = { render: () => <ComposerExample /> }
function ComposerExample() {
  const [origin, set] = useState<Origin>({ aiMedia: [0] })
  return (
    <DisclosureFields
      value={origin}
      media={['photo 1 · Harbour', 'photo 2 · Jetty']}
      onChange={set}
      required
      blocked={false}
      disabled={false}
    />
  )
}
export const Comparison = { render: () => <ComparisonExample /> }
export function ComparisonExample() {
  return (
    <main className="mx-auto max-w-5xl space-y-5 p-4">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          Heard · Policy preview
        </p>
        <h1 className="text-2xl font-semibold">What reaches each feed?</h1>
        <p className="text-sm text-muted-foreground">
          Try the same three examples on both servers. Settings and reports here are simulated.
        </p>
      </header>
      <div className="grid gap-4 md:grid-cols-2">
        <Example title="Heard" initial={heard} />
        <Example title="Blitters" initial={blitters} />
      </div>
    </main>
  )
}
function Example({ title, initial }: { title: string; initial: Policy }) {
  const [policy, set] = useState(initial)
  const [reported, report] = useState(false)
  const picture = {
    actor: '@alex:town.example',
    post: true,
    origin: { declared: true, aiMedia: [0] },
  }
  const alert = {
    actor: weather,
    post: true,
    scheduled: true,
    origin: { declared: true, automated: true },
  }
  const blocked = refusal(policy, picture),
    paused = refusal(policy, alert)
  const card = 'space-y-2 rounded-xl border border-current/15 p-4'
  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <article className={card}>
        <div className="flex items-center justify-between gap-2">
          <strong>Harbour at dawn</strong>
          <span className="text-sm">{blocked ? 'Blocked' : 'Visible'}</span>
        </div>
        <div className="relative overflow-hidden rounded-lg">
          <svg
            aria-label="Example image of the harbour"
            role="img"
            viewBox="0 0 400 118"
            className="w-full"
          >
            <rect width="400" height="118" fill="#f1c594" />
            <circle cx="292" cy="56" r="36" fill="#fff3c3" />
            <path d="M0 10L72 56L118 32L212 80L400 44V118H0Z" fill="#688e94" />
            <path d="M0 78H400V118H0Z" fill="#20535d" />
            <path d="M132 72L177 19V72M181 44L210 72H181" fill="#fff9ea" />
            <path d="M128 76H215L202 86H145Z" fill="#17353b" />
            <path d="M256 87h63m-47 8h37m-25 8h18" stroke="#f1c594" strokeWidth="3" />
          </svg>
          <span className="absolute left-2 top-2 rounded-full bg-black/80 px-3 py-1 text-xs text-white">
            AI-generated image
          </span>
        </div>
        <p className="text-sm">
          {blocked
            ? 'Author preview only. The image can’t be posted.'
            : 'The author wrote the caption. The label applies to the picture.'}
        </p>
      </article>
      <article className={card}>
        <div className="flex justify-between gap-2">
          <strong>Weather service</strong>
          <span className="text-sm">{paused ? 'Paused' : 'Visible'}</span>
        </div>
        <p>Strong winds expected at the harbour from 4 pm.</p>
        {paused ? <p className="text-sm">{paused}</p> : <OriginLabels origin={alert.origin} />}
      </article>
      <article className={card}>
        <div className="flex justify-between gap-2">
          <strong>Alex · town.example</strong>
          <span className="text-sm">Visible</span>
        </div>
        <p>Our pier opens at nine.</p>
        <button
          className="min-h-11 text-left text-sm underline"
          disabled={reported}
          onClick={() => report(true)}
        >
          {reported ? 'Reported · still visible' : 'Report undisclosed AI or automation'}
        </button>
      </article>
      <aside className={card} aria-live="polite">
        <strong>Moderator queue · {reported ? 1 : 0}</strong>
        <p className="text-sm">
          {reported ? reportReason + ' · Alex · Awaiting review' : 'No open reports.'}
        </p>
      </aside>
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm underline">
          AI and automation settings
        </summary>
        <AutomationSettings
          key={policy.revision}
          policy={policy}
          busy={false}
          save={async (value) => {
            const { settings, restart } = value as { settings: Policy; restart: boolean }
            set(transition(policy, settings, restart))
            return true
          }}
        />
      </details>
    </section>
  )
}
