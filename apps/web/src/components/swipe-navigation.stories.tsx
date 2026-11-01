import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { HERD_FEED_FILTERS, HERD_FEED_FILTER_LABELS, type HerdFeedFilter } from '@heard/core'
import { HeardMark } from '@/components/heard-mark'
import { HerdDetailsContent } from '@/components/herd-details-panel'
import { ViewTabs } from '@/components/view-tabs'
import { YouPanelContent } from '@/components/you-panel'
import { useFeedSwipe } from '@/lib/client/feed-swipe'
import {
  HOME_VIEWS,
  HOME_VIEW_LABELS,
  homeSwipe,
  nextInCycle,
  type HomeView,
} from '@/lib/client/home-views'

/**
 * # Mobile swipe navigation
 *
 * Built in the app (Home and /herds). These stories use the app's own ViewTabs, swipe rules
 * (`useFeedSwipe`, `homeSwipe`), You panel and herd details content, with sample posts.
 *
 * **Home** (reopens on the view last chosen on this device)
 * - Swipe **left** moves to the next view: Main feed → People I follow → My connections, and
 *   stops there (no wrap).
 * - Swipe **right** goes back one view. On Main feed it opens the **You** panel: your profile,
 *   New post, your latest posts, Settings, and Heard Operations for operators.
 * - The avatar button opens You from any view. Posting never needs a swipe or a scroll: a
 *   floating Post button above the bottom bar on phones (as on X, Threads and Bluesky), and a
 *   "What's on your mind?" prompt beside the tabs on desktop.
 * - Swipe up scrolls the feed as usual. Pull down keeps the browser's own refresh; there's no
 *   swipe-down action.
 *
 * **Herds** (/herds always starts on All)
 * - Swipe **left** moves to the next filter: All → Trending → Liked → Latest → Random → Followed →
 *   Followed Mix, then back to All.
 * - Swipe **right** on a herd post opens **that herd's details**. Tapping "In <herd>" on a post
 *   does the same.
 *
 * **Every swipe has a visible, tappable equivalent.** The tabs and dots (Home), the filter chips
 * (Herds), the avatar (You) and the herd name (details) work with touch, keyboard and screen
 * readers, and on desktop, where swipes are off.
 *
 * **Gesture rules** (see the "Gesture rules" story)
 * 1. A swipe counts only if it starts 24 px or more from both screen edges. The left edge belongs
 *    to iOS and Android back, which web code can't disable in Safari or an installed PWA.
 * 2. It must be horizontal: travel of 56 px or more, horizontal at least twice the vertical, and
 *    fast enough or past 30% of the width. Anything else is a normal scroll.
 * 3. A swipe is ignored when it starts on an image carousel, a horizontally scrollable row (filter
 *    chips, tabs), a video, a text field, selected text, or anything marked `data-swipe-ignore`.
 *    It's also ignored while a dialog or panel is open. Touch only: mouse and pen never swipe.
 * 4. The feed sets `touch-action: pan-y pinch-zoom`, so vertical scroll, pull-to-refresh and
 *    zoom stay native.
 * 5. Reduced motion: no sliding. The view changes in place.
 * 6. Each view change is announced ("My connections, 3 of 3"), and focus stays put. Panels are
 *    modal dialogs that trap focus and close with Esc, Close, the scrim or a swipe left.
 *
 * Encryption is unaffected: views only change which already-decrypted posts are shown, and My
 * connections keeps its Connections-only label.
 */
const meta = {
  title: 'Design/Swipe navigation',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const phone = { viewport: { value: 'phone' } }
const phoneDark = { viewport: { value: 'phone' }, theme: 'dark' }
const desktop = { viewport: { value: 'desktop' } }

const POSTS: Record<
  HomeView,
  { name: string; body: string; private?: boolean; photos?: number }[]
> = {
  main: [
    {
      name: 'Tilly Hargreaves',
      body: 'Sunrise at Whitecloud this morning. Worth the 5am alarm.',
      photos: 3,
    },
    { name: 'Salem Silva', body: 'Who is up for Manly Dam on Sunday? Trails are dry.' },
    { name: 'Kirra Walsh', body: 'Tawny frogmouths on the back fence again tonight.' },
  ],
  following: [
    { name: 'Gav', body: 'New playlist for the long drive north. Suggestions welcome.' },
    {
      name: 'Tilly Hargreaves',
      body: 'Finally finished the sourdough starter. Her name is Doughlores.',
    },
  ],
  connections: [
    { name: 'Amy Down', body: 'Dinner at ours Saturday? Bring the good bread.', private: true },
    {
      name: 'Salem Silva',
      body: 'Photos from the trip are in the album.',
      private: true,
      photos: 2,
    },
  ],
}

function Avatar({ name, size = 'h-9 w-9' }: { name: string; size?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-200`}
    >
      {name.charAt(0)}
    </span>
  )
}

function Lock() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  )
}

function PhoneTop({ onYou, title }: { onYou: () => void; title?: string }) {
  return (
    <header className="flex min-h-14 items-center gap-2 px-3">
      <button
        type="button"
        onClick={onYou}
        aria-label="You: profile, posts and New post"
        className="flex min-h-11 min-w-11 items-center justify-center rounded-full"
      >
        <Avatar name="Brad Down" />
      </button>
      <span className="flex flex-1 items-center justify-center gap-2 text-lg font-semibold">
        <HeardMark size={22} />
        {title ?? 'heard'}
      </span>
      <span className="w-11" />
    </header>
  )
}

function BottomBar({ active }: { active: 'Home' | 'Herds' }) {
  return (
    <nav
      aria-label="Main navigation"
      className="sticky bottom-0 flex justify-around border-t border-gray-200 bg-[var(--background)] px-2 py-2 dark:border-gray-800"
    >
      {['Home', 'People', 'Herds', 'Messages', 'Activity'].map((item) => (
        <a
          key={item}
          href="#nav"
          aria-current={item === active ? 'page' : undefined}
          className={`flex min-h-11 items-center rounded-full px-3 text-xs ${
            item === active ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : ''
          }`}
        >
          {item}
        </a>
      ))}
    </nav>
  )
}

function PostCard({
  name,
  body,
  isPrivate,
  photos = 0,
  herd,
  onHerd,
}: {
  name: string
  body: string
  isPrivate?: boolean
  photos?: number
  herd?: string
  onHerd?: () => void
}) {
  return (
    <article className="border-b border-gray-200 px-4 py-3 dark:border-gray-800">
      <div className="flex items-center gap-2">
        <Avatar name={name} size="h-8 w-8" />
        <span className="text-sm font-medium">{name}</span>
        {herd && (
          <button
            type="button"
            onClick={onHerd}
            className="ml-auto min-h-9 rounded-full border border-gray-300 px-3 text-xs dark:border-gray-700"
            aria-label={`In ${herd}: herd details`}
          >
            In {herd}
          </button>
        )}
        {isPrivate && (
          <span className="ml-auto inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400">
            <Lock /> Connections only
          </span>
        )}
      </div>
      <p className="mt-2 text-[15px] leading-snug">{body}</p>
      {photos > 0 && (
        <div
          data-swipe-ignore=""
          role="group"
          aria-label="Photos, swipe to browse"
          className="mt-2 flex snap-x gap-2 overflow-x-auto"
        >
          {Array.from({ length: photos }, (_, i) => (
            <div
              key={i}
              className="h-36 w-56 shrink-0 snap-start rounded-xl bg-gradient-to-br from-amber-200 to-rose-300 dark:from-amber-900 dark:to-rose-900"
            />
          ))}
        </div>
      )}
    </article>
  )
}

/** The app's SidePanel, drawn in place (not top-layer) so it stays inside the story frame. */
function Panel({
  label,
  onClose,
  children,
}: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <div className="absolute inset-0 z-20 flex">
      <div role="dialog" aria-modal="true" aria-label={label} className="side-panel-sheet">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{label}</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-full border border-gray-400/40 px-4 text-sm"
          >
            Close
          </button>
        </div>
        {children}
      </div>
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="flex-1 bg-black/40"
        tabIndex={-1}
      />
    </div>
  )
}

function YouPanel({ onClose, operator = false }: { onClose: () => void; operator?: boolean }) {
  return (
    <Panel label="You" onClose={onClose}>
      <YouPanelContent
        heard={null}
        name="Brad Down"
        userId="@braddown:heardme.app"
        avatarMxc={null}
        connectionCount={42}
        operator={operator}
        posts={[
          {
            eventId: '$1',
            body: 'Prompting tip: describe the light before the subject.',
            images: [],
          },
          { eventId: '$2', body: 'Back from Vietnam. Photos soon!', images: [] },
        ]}
        composer={
          <button type="button" className="you-new-post">
            New post
          </button>
        }
      />
    </Panel>
  )
}

function PostPrompt() {
  return (
    <button type="button" className="home-post-prompt">
      <span className="home-post-prompt-text">What’s on your mind?</span>
      <span className="home-post-prompt-action">Post</span>
    </button>
  )
}

function HomeFlow({
  initialView = 'main',
  panel = false,
  operator = false,
}: {
  initialView?: HomeView
  panel?: boolean
  operator?: boolean
}) {
  const [view, setView] = useState<HomeView>(initialView)
  const [open, setOpen] = useState(panel)
  const swipe = useFeedSwipe({
    enabled: !open,
    onSwipe: (direction) => {
      const next = homeSwipe(view, direction)
      if (next === 'you') setOpen(true)
      else if (next) setView(next)
    },
  })
  const index = HOME_VIEWS.indexOf(view)
  const left = HOME_VIEWS[index + 1]
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop onYou={() => setOpen(true)} />
      <div className="home-views px-3">
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={setView}
        />
        {/* A floating Post button on phones: posting never needs a swipe or a scroll. */}
        <PostPrompt />
      </div>
      <section aria-label={HOME_VIEW_LABELS[view]} className="flex-1" {...swipe}>
        {view === 'connections' && (
          <p className="mx-4 mb-1 inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400">
            <Lock /> Connections only: end-to-end encrypted posts from the people you’re connected
            with.
          </p>
        )}
        {POSTS[view].map((p) => (
          <PostCard
            key={p.body}
            name={p.name}
            body={p.body}
            isPrivate={p.private}
            photos={p.photos}
          />
        ))}
        <p className="px-4 py-6 text-center text-xs text-gray-600 dark:text-gray-400">
          {left ? `Swipe left for ${HOME_VIEW_LABELS[left]} · ` : ''}
          swipe right for {index === 0 ? 'You' : HOME_VIEW_LABELS[HOME_VIEWS[index - 1]!]}
        </p>
      </section>
      <BottomBar active="Home" />
      {open && <YouPanel onClose={() => setOpen(false)} operator={operator} />}
    </div>
  )
}

const HERD_POSTS = [
  {
    herd: 'Mountain Bikers',
    name: 'Salem Silva',
    body: 'Manly Dam Sunday 7am, meet at the car park.',
  },
  {
    herd: 'Backyard Birders',
    name: 'Kirra Walsh',
    body: 'Rainbow lorikeets took over the feeder.',
    photos: 2,
  },
  {
    herd: 'Sourdough Club',
    name: 'Tilly Hargreaves',
    body: 'Is 78% hydration too much for a first loaf?',
  },
]

function HerdDetails({ herd, onClose }: { herd: string; onClose: () => void }) {
  const [following, setFollowing] = useState(false)
  return (
    <Panel label="Herd details" onClose={onClose}>
      <HerdDetailsContent
        heard={null}
        roomId="!herd:heardme.app"
        name={herd}
        imageMxc={null}
        topic="Trails, rides and dirt"
        description="For those that like the dirt and don’t like gravity!"
        meta="Open to join · 128 members"
        following={following}
        onFollow={async (follow) => setFollowing(follow)}
      />
    </Panel>
  )
}

/** The app's filter chips (the tap equivalent of swiping left on Herds). */
function HerdChips({
  filter,
  onSelect,
}: {
  filter: HerdFeedFilter
  onSelect: (filter: HerdFeedFilter) => void
}) {
  return (
    <>
      <nav aria-label="Filter herd posts" className="herd-filters px-3 pt-2" data-swipe-ignore="">
        {HERD_FEED_FILTERS.map((value) => (
          <a
            key={value}
            href={`#${value}`}
            onClick={(event) => {
              event.preventDefault()
              onSelect(value)
            }}
            aria-current={filter === value ? 'page' : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm ${
              filter === value
                ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900'
                : 'border-gray-300 dark:border-gray-700'
            }`}
          >
            {HERD_FEED_FILTER_LABELS[value]}
          </a>
        ))}
      </nav>
      <p className="sr-only" aria-live="polite">
        {HERD_FEED_FILTER_LABELS[filter]}, {HERD_FEED_FILTERS.indexOf(filter) + 1} of{' '}
        {HERD_FEED_FILTERS.length}
      </p>
    </>
  )
}

function HerdsFlow({
  initialFilter = 'all',
  details,
}: {
  initialFilter?: HerdFeedFilter
  details?: string
}) {
  const [filter, setFilter] = useState<HerdFeedFilter>(initialFilter)
  const [open, setOpen] = useState<string | null>(details ?? null)
  const [you, setYou] = useState(false)
  const swipe = useFeedSwipe({
    enabled: !open && !you,
    onSwipe: (direction, start) => {
      if (direction === 'left') return setFilter(nextInCycle(HERD_FEED_FILTERS, filter))
      const herd =
        start.target instanceof Element
          ? start.target.closest<HTMLElement>('[data-herd]')?.dataset.herd
          : undefined
      if (herd) setOpen(herd)
    },
  })
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop onYou={() => setYou(true)} title="Herds" />
      <HerdChips filter={filter} onSelect={setFilter} />
      <section
        aria-label={`${HERD_FEED_FILTER_LABELS[filter]} herd posts`}
        className="flex-1"
        {...swipe}
      >
        {HERD_POSTS.map((p) => (
          <div key={p.body} data-herd={p.herd}>
            <PostCard
              name={p.name}
              body={p.body}
              photos={p.photos}
              herd={p.herd}
              onHerd={() => setOpen(p.herd)}
            />
          </div>
        ))}
        <p className="px-4 py-6 text-center text-xs text-gray-600 dark:text-gray-400">
          Swipe left for {HERD_FEED_FILTER_LABELS[nextInCycle(HERD_FEED_FILTERS, filter)]} · swipe
          right on a post for its herd
        </p>
      </section>
      <BottomBar active="Herds" />
      {open && <HerdDetails herd={open} onClose={() => setOpen(null)} />}
      {you && <YouPanel onClose={() => setYou(false)} />}
    </div>
  )
}

/** Where a swipe may start, and what each direction does. */
function GestureRules() {
  return (
    <div className="relative min-h-[844px] p-0">
      <div className="absolute inset-y-0 left-0 w-6 bg-rose-500/25" />
      <div className="absolute inset-y-0 right-0 w-6 bg-rose-500/25" />
      <div className="mx-8 space-y-4 py-6 text-sm">
        <h1 className="text-xl font-semibold">Gesture rules</h1>
        <p>
          <strong>Red edges (24 px):</strong> no app swipes start here. The left edge is iOS and
          Android back, and web code can’t turn that off.
        </p>
        <ul className="space-y-2">
          <li>
            <strong>← Swipe left:</strong> next view on Home (stops at My connections) or next
            filter on Herds (wraps back to All).
          </li>
          <li>
            <strong>→ Swipe right:</strong> Home goes back one view, and opens You from Main feed.
            On Herds it opens the details of the herd whose post you swiped.
          </li>
          <li>
            <strong>↑ Swipe up:</strong> scroll.
          </li>
          <li>
            <strong>↓ Pull down:</strong> the browser’s refresh. No app action.
          </li>
        </ul>
        <div data-swipe-ignore="" className="rounded-xl border border-dashed border-gray-400 p-3">
          <strong>Ignored starts:</strong> photo carousels, tabs, filter chips and other sideways
          scrollers, video, text fields, selected text, open dialogs. Mouse and pen never swipe.
        </div>
        <p>
          <strong>Counts as a swipe:</strong> 56 px or more sideways, at least twice the vertical
          movement, and fast or past 30% of the screen width. Otherwise it’s a scroll.
        </p>
        <p>
          <strong>Always tappable instead:</strong> the tabs and dots, the filter chips, the avatar
          (You) and the herd name (details). Keyboard: arrow keys move between tabs, and Esc closes
          a panel.
        </p>
        <p>
          <strong>Reduced motion:</strong> no sliding; the view swaps in place.
        </p>
      </div>
    </div>
  )
}

/** Desktop: no swipes. The same views are tabs beside the Post prompt; the avatar opens You. */
function DesktopFallback() {
  const [view, setView] = useState<HomeView>('main')
  return (
    <div className="mx-auto max-w-6xl p-6">
      <div className="home-views">
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={setView}
        />
        <PostPrompt />
      </div>
      <div className="grid grid-cols-3 gap-4">
        {POSTS[view].map((p) => (
          <div key={p.body} className="rounded-2xl border border-gray-200 dark:border-gray-800">
            <PostCard name={p.name} body={p.body} isPrivate={p.private} />
          </div>
        ))}
      </div>
    </div>
  )
}

export const HomeMainFeedPhone: Story = { render: () => <HomeFlow />, globals: phone }
export const HomeMainFeedPhoneDark: Story = { render: () => <HomeFlow />, globals: phoneDark }
export const HomePeopleIFollowPhone: Story = {
  render: () => <HomeFlow initialView="following" />,
  globals: phone,
}
export const HomeMyConnectionsPhone: Story = {
  render: () => <HomeFlow initialView="connections" />,
  globals: phone,
}
export const HomeMyConnectionsPhoneDark: Story = {
  render: () => <HomeFlow initialView="connections" />,
  globals: phoneDark,
}
export const YouPanelOpenPhone: Story = { render: () => <HomeFlow panel />, globals: phone }
export const YouPanelOpenPhoneDark: Story = { render: () => <HomeFlow panel />, globals: phoneDark }
export const YouPanelOperatorPhone: Story = {
  render: () => <HomeFlow panel operator />,
  globals: phone,
}
export const HerdsAllPhone: Story = { render: () => <HerdsFlow />, globals: phone }
export const HerdsAllPhoneDark: Story = { render: () => <HerdsFlow />, globals: phoneDark }
export const HerdsTrendingPhone: Story = {
  render: () => <HerdsFlow initialFilter="trending" />,
  globals: phone,
}
export const HerdDetailsOpenPhone: Story = {
  render: () => <HerdsFlow details="Mountain Bikers" />,
  globals: phone,
}
export const HerdDetailsOpenPhoneDark: Story = {
  render: () => <HerdsFlow details="Mountain Bikers" />,
  globals: phoneDark,
}
export const GestureRulesPhone: Story = { render: () => <GestureRules />, globals: phone }
export const GestureRulesPhoneDark: Story = { render: () => <GestureRules />, globals: phoneDark }
export const DesktopTabs: Story = { render: () => <DesktopFallback />, globals: desktop }
