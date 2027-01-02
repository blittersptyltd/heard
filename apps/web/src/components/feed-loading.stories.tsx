import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import HerdLoading from '@/app/(app)/g/[roomId]/loading'
import ProfileLoading from '@/app/(app)/u/[username]/loading'
import { ViewTabs } from '@/components/view-tabs'
import {
  FeedSkeleton,
  Spinner,
  ChatSkeleton,
  ConversationsSkeleton,
} from '@/components/feed-loading'
import { HOME_VIEWS, HOME_VIEW_LABELS } from '@/lib/client/home-views'

/**
 * # Feed loading
 *
 * Built in the app: Home (first sync) and /herds (first page of community posts) show **skeleton post
 * cards** in the responsive feed columns until real posts arrive. They hold the feed's shape (author
 * row, a photo, text), so it reads as "loading" at a glance and there's nothing to swipe yet.
 * Swipes while loading are harmless: they only change which view will show once posts arrive.
 *
 * Older posts at the end of a feed load with a **spinner**.
 *
 * **Progressive loading**
 * - The feed renders 8 cards first, then the next 8 when the reader gets within about two screens
 *   of the end (IntersectionObserver on the feed's own scroller).
 * - Photos download and decrypt only when within about one screen; until then a placeholder holds
 *   their exact size, so nothing jumps.
 * - Connections-only posts are decrypted exactly as before; only the timing of photo downloads
 *   changes.
 *
 * **Accessibility**: one polite status ("Loading your feed…"), the list carries `aria-busy` while
 * waiting. Feed cards stay still; spinners stop animating under reduced motion.
 */
const meta = {
  title: 'Design/Feed loading',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const phone = { viewport: { value: 'phone' } }
const phoneDark = { viewport: { value: 'phone' }, theme: 'dark' }
const desktop = { viewport: { value: 'desktop' } }

function HomeLoading() {
  return (
    <main className="px-3 pt-3">
      <ViewTabs
        views={HOME_VIEWS}
        labels={HOME_VIEW_LABELS}
        current="main"
        onSelect={() => undefined}
        label="Home views"
        testId="home-view-tabs"
      />
      <div className="px-1 pt-1">
        <FeedSkeleton label="Loading your feed…" />
      </div>
    </main>
  )
}

function OlderPosts() {
  return (
    <main className="mx-auto max-w-2xl px-3 pt-24">
      <Spinner label="Loading older posts…" testId="history-spinner" />
    </main>
  )
}

export const HerdPhone: Story = {
  name: 'Community Phone',
  render: () => <HerdLoading />,
  globals: phoneDark,
}
export const HerdDesktop: Story = {
  name: 'Community Desktop',
  render: () => <HerdLoading />,
  globals: desktop,
}

export const ProfilePhone: Story = { render: () => <ProfileLoading />, globals: phoneDark }
export const ProfileDesktop: Story = { render: () => <ProfileLoading />, globals: desktop }

export const HomeSkeletonPhone: Story = { render: () => <HomeLoading />, globals: phone }
export const HomeSkeletonPhoneDark: Story = { render: () => <HomeLoading />, globals: phoneDark }
export const HerdsSkeletonPhone: Story = {
  name: 'Communities Skeleton Phone',
  render: () => (
    <main className="px-4 pt-20">
      <FeedSkeleton presentation="stream" label="Loading communities…" />
    </main>
  ),
  globals: phone,
}
export const OlderPostsSpinnerPhone: Story = { render: () => <OlderPosts />, globals: phone }
export const OlderPostsSpinnerPhoneDark: Story = {
  render: () => <OlderPosts />,
  globals: phoneDark,
}
export const HomeSkeletonDesktop: Story = { render: () => <HomeLoading />, globals: desktop }

export const ConversationConnecting: Story = { render: () => <ChatSkeleton /> }
export const ConversationHistory: Story = {
  render: () => <ChatSkeleton compact label="Loading earlier messages…" />,
}

export const ConversationList: Story = { render: () => <ConversationsSkeleton /> }

export const HerdsSkeletonDesktop: Story = {
  name: 'Communities Skeleton Desktop',
  render: () => (
    <main className="px-4 pt-3">
      <FeedSkeleton presentation="stream" label="Loading communities…" />
    </main>
  ),
  globals: desktop,
}
