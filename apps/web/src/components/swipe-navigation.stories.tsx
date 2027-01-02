import { CloseIconButton } from './close-icon-button'
import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { HERD_VIEWS, HERD_VIEW_LABELS, type HerdView } from '@/lib/client/herd-views'
import { HeardMark } from '@/components/heard-mark'
import { HerdDetailsContent } from '@/components/herd-details-panel'
import { HerdsFeedHeader } from '@/components/herds-feed-header'
import { ViewTabs } from '@/components/view-tabs'
import { CreatePostDialog } from '@/components/create-post-dialog'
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
 * (`useFeedSwipe`, `homeSwipe`), community details content, with sample posts.
 *
 * **Home** (reopens on the view last chosen on this device)
 * - Swipe **left** moves to the next view: All → Followed → Connected, and
 *   stops there (no wrap).
 * - Swipe **right** goes back one view and stops at All.
 * - Phones show the current filter title beside the dots. Tabs remain keyboard accessible.
 * - Tap the avatar to navigate to your profile: profile card, Post button, then full posts.
 * - Mobile feeds have no floating Post button. Desktop keeps the button beside the tabs.
 * - Swipe up scrolls the feed as usual. Pull down keeps the browser's own refresh; there's no
 *   swipe-down action.
 *
 * **Communities** (/herds always starts on All)
 * - Phones: no Communities card atop the feed. Just the dots and a compact **Communities** button, which opens
 *   the **Communities panel**: the filters, New community, Your communities and Find communities.
 * - Swipe **left** moves to the next filter: All → Trending → Liked → Latest → Random → Followed →
 *   Followed Mix, then back to All.
 * - Swipe **right** on a community post opens **that community's details**. Tapping the community name on a post
 *   does the same. Swipe right anywhere else opens the Communities panel.
 * - Desktop is unchanged: the Communities card with its filter chips.
 *
 * **Every swipe has a tappable equivalent.** The avatar (your profile), the Communities button and its filter
 * chips, the community name (details), and the tabs for keyboard and screen readers. On desktop,
 * where swipes are off, the tabs are visible.
 *
 * **Gesture rules** (see the "Gesture rules" story)
 * 1. A swipe counts only if it starts 24 px or more from both screen edges. The left edge belongs
 *    to iOS and Android back, which web code can't disable in Safari or an installed PWA.
 * 2. It must be horizontal: travel of 56 px or more, horizontal at least twice the vertical, and
 *    fast enough or past 30% of the width. Anything else is a normal scroll.
 * 3. A swipe is ignored when it starts on filter chips, tabs, a video, a text field, selected
 *    text, or anything marked `data-swipe-ignore`, and while a dialog or panel is open. On a photo
 *    carousel, swipes stay with the photos, including at either end. Touch only: mouse and pen never swipe.
 * 4. The feed sets `touch-action: pan-y pinch-zoom`, so vertical scroll, pull-to-refresh and
 *    zoom stay native.
 * 5. Reduced motion: no sliding. The view changes in place.
 * 6. Each view change is announced ("Connected, 3 of 3"), and focus stays put. Panels are
 *    modal dialogs that trap focus and close with Esc, Close, the scrim or a swipe left.
 *
 * Encryption is unaffected: views only change which already-decrypted posts are shown, and My
 * connections are selected by author, not encryption.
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
  trending: [{ name: 'Salem Silva', body: 'A conversation people are joining today.' }],
  saved: [{ name: 'Tilly Hargreaves', body: 'A post you saved.' }],
  liked: [{ name: 'Tilly Hargreaves', body: 'A post you liked.' }],
  'followed-mix': [{ name: 'Gav', body: 'From someone you follow.' }],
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
    { name: 'Tilly Hargreaves', body: 'A new outfit for the weekend.', photos: 1 },
    { name: 'Kirra Walsh', body: 'Morning coffee and a new design.', photos: 1 },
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

function PhoneTop({ onYou, title }: { onYou: (compose: boolean) => void; title?: string }) {
  return (
    <header className="flex min-h-14 items-center justify-between gap-2 px-3">
      <span className="flex items-center gap-2 text-lg font-semibold">
        <HeardMark size={22} />
        {title ?? 'heard'}
      </span>
      <div className="profile-post-control" role="group" aria-label="Your profile and posting">
        <button
          type="button"
          onClick={() => onYou(false)}
          aria-label="Your profile"
          className="profile-post-avatar"
        >
          <Avatar name="Brad Down" />
        </button>
        <button
          type="button"
          onClick={() => onYou(true)}
          aria-label="Post as Brad Down"
          className="profile-post-action"
        >
          Post
        </button>
      </div>
    </header>
  )
}

function BottomBar({ active }: { active: 'Home' | 'Communities' }) {
  return (
    <nav
      aria-label="Main navigation"
      className="sticky bottom-0 flex justify-around border-t border-gray-200 bg-[var(--background)] px-2 py-2 dark:border-gray-800"
    >
      {['Home', 'People', 'Communities', 'Messages', 'Activity'].map((item) => (
        <a
          key={item}
          href="#nav"
          aria-current={item === active ? 'page' : undefined}
          className="flex min-h-11 items-center text-xs"
        >
          {/* The active pill hugs the label (as in the app's bottom bar), inside a 44px target. */}
          <span
            className={`rounded-full px-2.5 py-1.5 ${
              item === active ? 'bg-gray-900 text-white dark:bg-white dark:text-gray-900' : ''
            }`}
          >
            {item}
          </span>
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
            aria-label={`${herd}: community details`}
          >
            {herd}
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
          <CloseIconButton onClick={onClose} />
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

/** Fixture for the existing profile route; the avatar navigates here, never opens a drawer. */
function ProfilePreview({ onBack, compose = false }: { onBack: () => void; compose?: boolean }) {
  const [requested, setRequested] = useState(compose)
  return (
    <div className="mx-auto w-full max-w-xl p-3">
      <button type="button" className="min-h-11 underline" onClick={onBack}>
        Back to feed
      </button>
      <section className="rounded-2xl border border-gray-400/30 p-4">
        <div className="mb-4 flex items-center gap-3">
          <Avatar name="Brad Down" size="h-14 w-14" />
          <div>
            <h1 className="text-xl font-semibold">Brad Down</h1>
            <p>@braddown</p>
          </div>
        </div>
        <CreatePostDialog
          context="Your profile"
          label="Post"
          openRequested={requested}
          onRequestClose={() => setRequested(false)}
        >
          {(close) => (
            <form
              onSubmit={(event) => {
                event.preventDefault()
                close()
              }}
            >
              <label>
                Share something
                <textarea className="block w-full rounded border p-3 text-base" />
              </label>
              <button className="min-h-11 rounded-full border px-4" type="submit">
                Post
              </button>
            </form>
          )}
        </CreatePostDialog>
      </section>
      <PostCard name="Brad Down" body="Back from Vietnam. Photos soon!" photos={2} />
      <PostCard name="Brad Down" body="A quiet morning at home." />
    </div>
  )
}

function HomeFlow({
  initialView = 'main',
  panel = false,
}: {
  initialView?: HomeView
  panel?: boolean
}) {
  const [view, setView] = useState<HomeView>(initialView)
  const [open, setOpen] = useState(panel)
  const [compose, setCompose] = useState(false)
  const swipe = useFeedSwipe({
    enabled: !open,
    onSwipe: (direction) => {
      const next = homeSwipe(view, direction)
      if (next) setView(next)
    },
  })
  if (open) return <ProfilePreview compose={compose} onBack={() => setOpen(false)} />
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop
        onYou={(requested) => {
          setCompose(requested)
          setOpen(true)
        }}
      />
      <div className="home-views px-3">
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={setView}
        />
      </div>
      <section aria-label={HOME_VIEW_LABELS[view]} className="flex-1" {...swipe}>
        {POSTS[view].map((p) => (
          <PostCard
            key={p.body}
            name={p.name}
            body={p.body}
            isPrivate={p.private}
            photos={p.photos}
          />
        ))}
      </section>
      <BottomBar active="Home" />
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
    <Panel label="Community details" onClose={onClose}>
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

/** Phones: the dots and a compact Communities button instead of the Communities card. */
function HerdsCompact({
  filter,
  onSelect,
  onMenu,
}: {
  filter: HerdView
  onSelect: (filter: HerdView) => void
  onMenu: () => void
}) {
  return (
    <div className="herds-compact px-3 pt-1">
      <ViewTabs
        label="Community feed filters"
        views={HERD_VIEWS}
        labels={HERD_VIEW_LABELS}
        current={filter}
        onSelect={onSelect}
      />
      <button
        type="button"
        className="herds-menu-button"
        aria-label="Communities: filters, your communities, find and new"
        onClick={onMenu}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true" className="h-4 w-4">
          <circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path
            d="M12.5 12.5 L17 17"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        Communities
      </button>
    </div>
  )
}

/** The Communities panel: the app's Communities card content (compact), with sample communities. */
function HerdsPanel({ filter, onClose }: { filter: HerdView; onClose: () => void }) {
  return (
    <Panel label="Communities" onClose={onClose}>
      <HerdsFeedHeader
        compact
        filter={filter}
        followCount={4}
        yourHerds={[
          { roomId: '!a', name: 'Mountain Bikers' },
          { roomId: '!b', name: 'The Girls' },
          { roomId: '!c', name: 'Daily Choices' },
        ]}
        invitations={[]}
        results={[
          { roomId: '!d', name: 'Backyard Birders' },
          { roomId: '!e', name: 'Sourdough Club' },
        ]}
        searched=""
        searching={false}
        onSearch={() => {}}
      />
    </Panel>
  )
}

function HerdsFlow({
  initialFilter = 'latest',
  details,
  menu = false,
}: {
  initialFilter?: HerdView
  details?: string
  menu?: boolean
}) {
  const [filter, setFilter] = useState<HerdView>(initialFilter)
  const [open, setOpen] = useState<string | null>(details ?? null)
  const [you, setYou] = useState(false)
  const [compose, setCompose] = useState(false)
  const [herds, setHerds] = useState(menu)
  const swipe = useFeedSwipe({
    enabled: !open && !you && !herds,
    onSwipe: (direction, start) => {
      if (direction === 'left') return setFilter(nextInCycle(HERD_VIEWS, filter))
      const herd =
        start.target instanceof Element
          ? start.target.closest<HTMLElement>('[data-herd]')?.dataset.herd
          : undefined
      if (herd) setOpen(herd)
      else setHerds(true)
    },
  })
  if (you) return <ProfilePreview compose={compose} onBack={() => setYou(false)} />
  return (
    <div className="relative flex min-h-[844px] flex-col overflow-hidden">
      <PhoneTop
        onYou={(requested) => {
          setCompose(requested)
          setYou(true)
        }}
      />
      <HerdsCompact filter={filter} onSelect={setFilter} onMenu={() => setHerds(true)} />
      <section
        aria-label={`${HERD_VIEW_LABELS[filter]} community posts`}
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
      </section>
      <BottomBar active="Communities" />
      {open && <HerdDetails herd={open} onClose={() => setOpen(null)} />}
      {herds && <HerdsPanel filter={filter} onClose={() => setHerds(false)} />}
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
            <strong>← Swipe left:</strong> next view on Home (stops at Connected) or next filter on
            Communities (wraps back to All).
          </li>
          <li>
            <strong>→ Swipe right:</strong> Home goes back one view and stops at All. On Communities
            it opens the details of the community whose post you swiped, or the Communities panel
            anywhere else.
          </li>
          <li>
            <strong>↑ Swipe up:</strong> scroll.
          </li>
          <li>
            <strong>↓ Pull down:</strong> the browser’s refresh. No app action.
          </li>
        </ul>
        <div data-swipe-ignore="" className="rounded-xl border border-dashed border-gray-400 p-3">
          <strong>Ignored starts:</strong> tabs, filter chips, video, text fields, selected text,
          open dialogs. Mouse and pen never swipe. <strong>Photo carousels</strong> move their
          photos, including on the first and last photo.
        </div>
        <p>
          <strong>Counts as a swipe:</strong> 56 px or more sideways, at least twice the vertical
          movement, and fast or past 30% of the screen width. Otherwise it’s a scroll.
        </p>
        <p>
          <strong>Always tappable instead:</strong> the avatar (your profile), the Communities
          button and its filter chips, and the community name (details). Phones show the current
          filter title beside the dots; the tabs are there for screen readers and keyboards.
          Keyboard: arrow keys move between tabs, and Esc closes a panel.
        </p>
        <p>
          <strong>Reduced motion:</strong> no sliding; the view swaps in place.
        </p>
      </div>
    </div>
  )
}

/** Desktop: no swipes. The same views are tabs; the avatar + Post control links to your
 * profile page (no You panel on desktop). */
function DesktopFallback() {
  const [view, setView] = useState<HomeView>('main')
  const [profile, setProfile] = useState(false)
  const [compose, setCompose] = useState(false)
  if (profile) return <ProfilePreview compose={compose} onBack={() => setProfile(false)} />
  return (
    <div className="mx-auto max-w-6xl p-6">
      <PhoneTop
        onYou={(requested) => {
          setCompose(requested)
          setProfile(true)
        }}
      />
      <div className="home-views">
        <ViewTabs
          label="Home views"
          views={HOME_VIEWS}
          labels={HOME_VIEW_LABELS}
          current={view}
          onSelect={setView}
        />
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
export const ProfilePhone: Story = { render: () => <HomeFlow panel />, globals: phone }
export const ProfilePhoneDark: Story = { render: () => <HomeFlow panel />, globals: phoneDark }
export const HerdsAllPhone: Story = {
  name: 'Communities All Phone',
  render: () => <HerdsFlow />,
  globals: phone,
}
export const HerdsAllPhoneDark: Story = {
  name: 'Communities All Phone Dark',
  render: () => <HerdsFlow />,
  globals: phoneDark,
}
export const HerdsTrendingPhone: Story = {
  name: 'Communities Trending Phone',
  render: () => <HerdsFlow initialFilter="trending" />,
  globals: phone,
}
export const HerdsPanelOpenPhone: Story = {
  name: 'Communities Panel Open Phone',
  render: () => <HerdsFlow menu />,
  globals: phone,
}
export const HerdsPanelOpenPhoneDark: Story = {
  name: 'Communities Panel Open Phone Dark',
  render: () => <HerdsFlow menu />,
  globals: phoneDark,
}
export const HerdDetailsOpenPhone: Story = {
  name: 'Community Details Open Phone',
  render: () => <HerdsFlow details="Mountain Bikers" />,
  globals: phone,
}
export const HerdDetailsOpenPhoneDark: Story = {
  name: 'Community Details Open Phone Dark',
  render: () => <HerdsFlow details="Mountain Bikers" />,
  globals: phoneDark,
}
export const GestureRulesPhone: Story = { render: () => <GestureRules />, globals: phone }
export const GestureRulesPhoneDark: Story = { render: () => <GestureRules />, globals: phoneDark }
export const DesktopTabs: Story = { render: () => <DesktopFallback />, globals: desktop }
