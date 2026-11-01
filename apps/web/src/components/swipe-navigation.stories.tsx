import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { HERD_FEED_FILTERS, HERD_FEED_FILTER_LABELS, type HerdFeedFilter } from '@heard/core'
import { HeardMark } from '@/components/heard-mark'

/**
 * # Mobile swipe navigation (design only, not built)
 *
 * **Home**
 * - Swipe **left** moves to the next view: Main feed → People I follow → My connections, then back
 *   to Main feed.
 * - Swipe **right** opens the **You** panel: your profile, your posts and New post.
 * - Swipe up scrolls the feed as usual. Pull down keeps the browser's own refresh; there's no
 *   swipe-down action.
 *
 * **Herds** (/herds starts on All)
 * - Swipe **left** moves to the next filter: All → Trending → Liked → Latest → Random → Followed →
 *   Followed Mix.
 * - Swipe **right** on a herd post opens **that herd's details**.
 *
 * **Every swipe has a visible, tappable equivalent.** The tab strip with its dots, the avatar
 * button (You) and the herd name chip (herd details) work with touch, keyboard and screen
 * readers, and on desktop, where swipes are off.
 *
 * **Gesture rules** (see the "Gesture rules" story)
 * 1. A swipe counts only if it starts 24 px or more from both screen edges. The left edge belongs
 *    to iOS and Android back, which web code can't disable in Safari or an installed PWA.
 * 2. It must be horizontal: travel of 56 px or more, horizontal at least twice the vertical, and
 *    fast enough or past 30% of the width. Anything else is a normal scroll.
 * 3. A swipe is ignored when it starts on an image carousel, a horizontally scrollable row (filter
 *    chips), a video, a map, a text field, selected text, or anything marked `data-swipe-ignore`.
 *    It's also ignored while a dialog or panel is open.
 * 4. The feed sets `touch-action: pan-y`, so vertical scroll and pull-to-refresh stay native.
 * 5. Reduced motion: no sliding. The view changes in place with a short cross-fade.
 * 6. Each view change is announced ("My connections, 3 of 3"), and focus stays put. Panels are
 *    modal dialogs that trap focus and close with Esc, the scrim or a swipe left.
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

const FEED_VIEWS = ['Main feed', 'People I follow', 'My connections'] as const
type FeedView = (typeof FEED_VIEWS)[number]

const POSTS: Record<
  FeedView,
  { name: string; body: string; private?: boolean; photos?: number }[]
> = {
  'Main feed': [
    {
      name: 'Tilly Hargreaves',
      body: 'Sunrise at Whitecloud this morning. Worth the 5am alarm.',
      photos: 3,
    },
    { name: 'Salem Silva', body: 'Who is up for Manly Dam on Sunday? Trails are dry.' },
    { name: 'Kirra Walsh', body: 'Tawny frogmouths on the back fence again tonight.' },
  ],
  'People I follow': [
    { name: 'Gav', body: 'New playlist for the long drive north. Suggestions welcome.' },
    {
      name: 'Tilly Hargreaves',
      body: 'Finally finished the sourdough starter. Her name is Doughlores.',
    },
  ],
  'My connections': [
    { name: 'Amy Down', body: 'Dinner at ours Saturday? Bring the good bread.', private: true },
    {
      name: 'Salem Silva',
      body: 'Photos from the trip are in the album.',
      private: true,
      photos: 2,
    },
  ],
}

/** Swipe handling as specified, so the design can be tried on a phone in Storybook. */
function useSwipe(onLeft: () => void, onRight: () => void) {
  const start = useRef<{ x: number; y: number; t: number } | null>(null)
  const EDGE = 24
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      const target = event.target as HTMLElement
      const ignored = target.closest(
        '[data-swipe-ignore], input, textarea, select, video, [contenteditable="true"]',
      )
      const x = event.clientX
      if (event.pointerType === 'mouse' || ignored || x < EDGE || x > window.innerWidth - EDGE) {
        start.current = null
        return
      }
      start.current = { x, y: event.clientY, t: event.timeStamp }
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const from = start.current
      start.current = null
      if (!from || window.getSelection()?.toString()) return
      const dx = event.clientX - from.x
      const dy = event.clientY - from.y
      const fast = Math.abs(dx) / Math.max(1, event.timeStamp - from.t) > 0.4
      const far = Math.abs(dx) > window.innerWidth * 0.3
      if (Math.abs(dx) < 56 || Math.abs(dx) < 2 * Math.abs(dy) || !(fast || far)) return
      if (dx < 0) onLeft()
      else onRight()
    },
    style: { touchAction: 'pan-y' } as const,
  }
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

/** The visible fallback for every swipe: tabs, dots and a live announcement. */
function ViewTabs({
  label,
  views,
  current,
  onSelect,
  scroll = false,
}: {
  label: string
  views: readonly string[]
  current: number
  onSelect: (index: number) => void
  scroll?: boolean
}) {
  return (
    <div className="border-b border-gray-200 dark:border-gray-800">
      <div
        role="tablist"
        aria-label={label}
        data-swipe-ignore={scroll ? '' : undefined}
        className={`flex gap-1 px-3 ${scroll ? 'overflow-x-auto' : 'justify-between'}`}
      >
        {views.map((view, index) => (
          <button
            key={view}
            type="button"
            role="tab"
            aria-selected={index === current}
            onClick={() => onSelect(index)}
            className={`min-h-11 shrink-0 whitespace-nowrap border-b-2 px-3 text-sm ${
              index === current
                ? 'border-gray-900 font-semibold text-gray-900 dark:border-white dark:text-white'
                : 'border-transparent text-gray-600 dark:text-gray-400'
            } ${scroll ? '' : 'flex-1'}`}
          >
            {view}
          </button>
        ))}
      </div>
      <div className="flex justify-center gap-1.5 py-1.5" aria-hidden="true">
        {views.map((view, index) => (
          <span
            key={view}
            className={`h-1.5 rounded-full transition-all motion-reduce:transition-none ${
              index === current
                ? 'w-4 bg-gray-900 dark:bg-white'
                : 'w-1.5 bg-gray-300 dark:bg-gray-700'
            }`}
          />
        ))}
      </div>
      <p className="sr-only" aria-live="polite">
        {views[current]}, {current + 1} of {views.length}
      </p>
    </div>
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
            aria-label={`${herd}: herd details`}
          >
            {herd} ›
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

/** Panel from the left, opened by swipe right or the visible button. */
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
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex h-full w-[86%] max-w-sm flex-col gap-4 overflow-y-auto bg-[var(--background)] p-5 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          className="self-end rounded-full px-3 py-2 text-sm text-gray-600 dark:text-gray-300"
        >
          Close
        </button>
        {children}
      </div>
      <button
        type="button"
        aria-label="Close panel"
        onClick={onClose}
        className="flex-1 bg-black/40"
      />
    </div>
  )
}

function YouPanel({ onClose }: { onClose: () => void }) {
  return (
    <Panel label="You" onClose={onClose}>
      <div className="flex items-center gap-3">
        <Avatar name="Brad Down" size="h-14 w-14" />
        <div>
          <p className="text-lg font-semibold">Brad Down</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">@braddown · 42 connections</p>
        </div>
      </div>
      <button
        type="button"
        className="min-h-12 rounded-full bg-gray-900 px-5 font-medium text-white dark:bg-white dark:text-gray-900"
      >
        New post
      </button>
      <div>
        <h2 className="text-sm font-semibold">Your posts</h2>
        <ul className="mt-2 space-y-2 text-sm">
          {[
            'Prompting tip: describe the light before the subject.',
            'Back from Vietnam. Photos soon!',
          ].map((p) => (
            <li key={p} className="rounded-xl border border-gray-200 p-3 dark:border-gray-800">
              {p}
            </li>
          ))}
        </ul>
      </div>
      <a href="#profile" className="text-sm underline">
        Open your profile page
      </a>
    </Panel>
  )
}

function HomeFlow({ initialView = 0, panel = false }: { initialView?: number; panel?: boolean }) {
  const [view, setView] = useState(initialView)
  const [open, setOpen] = useState(panel)
  const next = () => setView((v) => (v + 1) % FEED_VIEWS.length)
  const swipe = useSwipe(next, () => setOpen(true))
  const name = FEED_VIEWS[view]!
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop onYou={() => setOpen(true)} />
      <ViewTabs label="Home views" views={FEED_VIEWS} current={view} onSelect={setView} />
      {/* Above the fold, always: posting never needs a swipe. */}
      <div className="px-4 py-3">
        <button
          type="button"
          className="flex min-h-12 w-full items-center gap-3 rounded-full border border-gray-300 px-4 text-left text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300"
        >
          <Avatar name="Brad Down" size="h-7 w-7" />
          What’s on your mind?
          <span className="ml-auto rounded-full bg-gray-900 px-3 py-1 text-xs font-medium text-white dark:bg-white dark:text-gray-900">
            Post
          </span>
        </button>
      </div>
      <section
        aria-label={name}
        className="flex-1"
        onPointerDown={swipe.onPointerDown}
        onPointerUp={swipe.onPointerUp}
        style={swipe.style}
      >
        {name === 'My connections' && (
          <p className="mx-4 mb-1 inline-flex items-center gap-1 text-xs text-gray-600 dark:text-gray-400">
            <Lock /> End-to-end encrypted. Only your connections see these.
          </p>
        )}
        {POSTS[name].map((p) => (
          <PostCard
            key={p.body}
            name={p.name}
            body={p.body}
            isPrivate={p.private}
            photos={p.photos}
          />
        ))}
        <p className="px-4 py-6 text-center text-xs text-gray-500 dark:text-gray-400">
          Swipe left for {FEED_VIEWS[(view + 1) % FEED_VIEWS.length]} · swipe right for You
        </p>
      </section>
      <BottomBar active="Home" />
      {open && <YouPanel onClose={() => setOpen(false)} />}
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
const HERD_LABELS = HERD_FEED_FILTERS.map((f: HerdFeedFilter) => HERD_FEED_FILTER_LABELS[f])

function HerdDetails({ herd, onClose }: { herd: string; onClose: () => void }) {
  return (
    <Panel label={`${herd} details`} onClose={onClose}>
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="h-14 w-14 rounded-2xl bg-gradient-to-br from-emerald-300 to-sky-400 dark:from-emerald-800 dark:to-sky-800"
        />
        <div>
          <p className="text-lg font-semibold">{herd}</p>
          <p className="text-sm text-gray-600 dark:text-gray-400">Public · 128 members</p>
        </div>
      </div>
      <p className="text-sm">For those that like the dirt and don’t like gravity!</p>
      <div className="flex gap-2">
        <button
          type="button"
          className="min-h-11 flex-1 rounded-full bg-gray-900 px-4 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
        >
          Follow
        </button>
        <a
          href="#herd"
          className="flex min-h-11 flex-1 items-center justify-center rounded-full border border-gray-300 text-sm dark:border-gray-700"
        >
          Open herd
        </a>
      </div>
      <div>
        <h2 className="text-sm font-semibold">Rules</h2>
        <p className="mt-1 text-sm text-gray-700 dark:text-gray-300">
          Be kind. Ride safe. No spam.
        </p>
      </div>
    </Panel>
  )
}

function HerdsFlow({ initialFilter = 0, details }: { initialFilter?: number; details?: string }) {
  const [filter, setFilter] = useState(initialFilter)
  const [open, setOpen] = useState<string | null>(details ?? null)
  const [touched, setTouched] = useState(HERD_POSTS[0]!.herd)
  const swipe = useSwipe(
    () => setFilter((f) => (f + 1) % HERD_LABELS.length),
    () => setOpen(touched),
  )
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop onYou={() => undefined} title="Herds" />
      <ViewTabs
        label="Herd filters"
        views={HERD_LABELS}
        current={filter}
        onSelect={setFilter}
        scroll
      />
      <section
        aria-label={`${HERD_LABELS[filter]} herd posts`}
        className="flex-1"
        onPointerDown={(e) => {
          const herd = (e.target as HTMLElement).closest<HTMLElement>('[data-herd]')?.dataset.herd
          if (herd) setTouched(herd)
          swipe.onPointerDown(e)
        }}
        onPointerUp={swipe.onPointerUp}
        style={swipe.style}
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
        <p className="px-4 py-6 text-center text-xs text-gray-500 dark:text-gray-400">
          Swipe left for {HERD_LABELS[(filter + 1) % HERD_LABELS.length]} · swipe right on a post
          for its herd
        </p>
      </section>
      <BottomBar active="Herds" />
      {open && <HerdDetails herd={open} onClose={() => setOpen(null)} />}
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
            <strong>← Swipe left:</strong> next view (Home) or next filter (Herds). Wraps around.
          </li>
          <li>
            <strong>→ Swipe right:</strong> You panel (Home) or the herd’s details (on a herd post).
          </li>
          <li>
            <strong>↑ Swipe up:</strong> scroll.
          </li>
          <li>
            <strong>↓ Pull down:</strong> the browser’s refresh. No app action.
          </li>
        </ul>
        <div data-swipe-ignore="" className="rounded-xl border border-dashed border-gray-400 p-3">
          <strong>Ignored starts:</strong> photo carousels, filter chips and other sideways
          scrollers, video, maps, text fields, selected text, open dialogs.
        </div>
        <p>
          <strong>Counts as a swipe:</strong> 56 px or more sideways, at least twice the vertical
          movement, and fast or past 30% of the screen width. Otherwise it’s a scroll.
        </p>
        <p>
          <strong>Always tappable instead:</strong> the tab strip and dots, the avatar (You) and the
          herd chip (details). Keyboard: arrow keys move between tabs, and Esc closes a panel.
        </p>
        <p>
          <strong>Reduced motion:</strong> no sliding; the view swaps in place.
        </p>
      </div>
    </div>
  )
}

/** Desktop: no swipes. The same views are tabs, and You is the profile card already on the left. */
function DesktopFallback() {
  const [view, setView] = useState(0)
  return (
    <div className="mx-auto grid max-w-6xl grid-cols-[280px_1fr] gap-6 p-6">
      <aside className="space-y-3 rounded-2xl border border-gray-200 p-5 dark:border-gray-800">
        <div className="flex items-center gap-3">
          <Avatar name="Brad Down" size="h-12 w-12" />
          <p className="font-semibold">Brad Down</p>
        </div>
        <button
          type="button"
          className="min-h-11 w-full rounded-full bg-gray-900 text-sm font-medium text-white dark:bg-white dark:text-gray-900"
        >
          New post
        </button>
      </aside>
      <div className="rounded-2xl border border-gray-200 dark:border-gray-800">
        <ViewTabs label="Home views" views={FEED_VIEWS} current={view} onSelect={setView} />
        {POSTS[FEED_VIEWS[view]!].map((p) => (
          <PostCard key={p.body} name={p.name} body={p.body} isPrivate={p.private} />
        ))}
      </div>
    </div>
  )
}

export const HomeMainFeedPhone: Story = { render: () => <HomeFlow />, globals: phone }
export const HomeMainFeedPhoneDark: Story = { render: () => <HomeFlow />, globals: phoneDark }
export const HomePeopleIFollowPhone: Story = {
  render: () => <HomeFlow initialView={1} />,
  globals: phone,
}
export const HomeMyConnectionsPhone: Story = {
  render: () => <HomeFlow initialView={2} />,
  globals: phone,
}
export const HomeMyConnectionsPhoneDark: Story = {
  render: () => <HomeFlow initialView={2} />,
  globals: phoneDark,
}
export const YouPanelOpenPhone: Story = { render: () => <HomeFlow panel />, globals: phone }
export const YouPanelOpenPhoneDark: Story = { render: () => <HomeFlow panel />, globals: phoneDark }
export const HerdsAllPhone: Story = { render: () => <HerdsFlow />, globals: phone }
export const HerdsAllPhoneDark: Story = { render: () => <HerdsFlow />, globals: phoneDark }
export const HerdsTrendingPhone: Story = {
  render: () => <HerdsFlow initialFilter={1} />,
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
