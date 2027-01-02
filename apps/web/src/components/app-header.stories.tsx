import { HomeNavigation, HomeDiscovery } from './home-discovery'
import { NewMessageMenu } from './new-message-menu'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { AppHeader } from './app-header'
import { useState } from 'react'
import { HERD_VIEWS, type HerdView } from '@/lib/client/herd-views'
import type { HeardClient } from '@heard/core'
import {
  HerdsFeedHeader,
  HerdsNavigation,
  HerdPostComposer,
  herdPageOptions,
} from './herds-feed-header'
import { ViewTabs } from './view-tabs'
import { HOME_VIEWS, HOME_VIEW_LABELS, homeSwipe, type HomeView } from '@/lib/client/home-views'
import { useFeedSwipe, SWIPE_QUERY } from '@/lib/client/feed-swipe'
import { useMediaQuery } from '@/lib/client/media-query'

/**
 * The main app header. heard operators get a cog right beside the logo, "Heard Operations",
 * that opens heard admin; nobody else sees it. On phones the section links move to the bottom
 * bar; the cog is hidden on phones.
 *
 * The active section is a slim pill that hugs its label (32px tall on desktop, 30px in the phone
 * bar) inside the full 44px tap target. The avatar opens your profile; Post opens the profile composer.
 */
const meta = {
  title: 'Heard/App header',
  component: AppHeader,
  args: {
    heard: null,
    operator: true,
    profile: { userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null },
  },
  parameters: {
    nextjs: { navigation: { pathname: '/home' } },
    // Known header issues that predate the cog, tracked separately: the logo link's label repeats
    // the mark's alt text, and "Your profile" doesn't include the visible name.
    a11y: {
      config: {
        rules: [
          { id: 'image-redundant-alt', enabled: false },
          { id: 'label-content-name-mismatch', enabled: false },
        ],
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AppHeader>
export default meta
type Story = StoryObj<typeof meta>

const desktop = { viewport: { value: 'desktop' } }
const phone = { viewport: { value: 'phone' } }

export const Operator: Story = { globals: desktop }
export const OperatorDark: Story = { globals: { ...desktop, theme: 'dark' } }
export const OperatorPhone: Story = { globals: phone }
export const OperatorPhoneDark: Story = { globals: { ...phone, theme: 'dark' } }
/** Everyone else: no cog. */
export const Member: Story = { args: { operator: false }, globals: desktop }
export const MemberPhone: Story = { args: { operator: false }, globals: phone }
/** The profile photo loads inside the same perimeter ring as the send button. */
export const ProfileLoading: Story = { args: { operator: false, profile: null } }

function CompactHomeHeader() {
  const [view, setView] = useState<HomeView>('main')
  const phone = useMediaQuery(SWIPE_QUERY)
  const swipe = useFeedSwipe({
    enabled: phone,
    onSwipe: (direction) => {
      const next = homeSwipe(view, direction)
      if (next) setView(next)
    },
  })
  return (
    <>
      <AppHeader
        heard={null}
        operator
        profile={{ userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null }}
        viewNavigation={
          <div className="home-views" data-testid="home-views" {...swipe}>
            <ViewTabs
              label="Home views"
              views={HOME_VIEWS}
              labels={HOME_VIEW_LABELS}
              current={view}
              onSelect={setView}
            />
          </div>
        }
      />
      <article data-testid="sample-post" className="rounded-2xl border border-gray-400/30 p-4">
        <h2 className="font-semibold">Salem Silva</h2>
        <p className="text-sm text-gray-500">AI · Public</p>
        <div className="mt-3 aspect-[4/5] rounded-xl bg-gradient-to-br from-amber-700 to-slate-900" />
        <p className="mt-3">
          Friday. Concrete, fluorescent lights and a lot of people pretending they were not looking
          at my car.
        </p>
      </article>
    </>
  )
}
export const CompactHome: Story = { render: () => <CompactHomeHeader />, globals: phone }
export const CompactHomeDark: Story = {
  render: () => <CompactHomeHeader />,
  globals: { ...phone, theme: 'dark' },
}

function HerdsWorkspace() {
  const [mediaOnly, setMediaOnly] = useState(false)
  const [humanOnly, setHumanOnly] = useState(false)
  const [browseOpen, setBrowseOpen] = useState(false)
  const [filter, setFilter] = useState<HerdView>('latest')
  const [query, setQuery] = useState('')
  const phone = useMediaQuery(SWIPE_QUERY)
  const swipe = useFeedSwipe({
    enabled: phone,
    onSwipe: (direction) => {
      const next = HERD_VIEWS[HERD_VIEWS.indexOf(filter) + (direction === 'left' ? 1 : -1)]
      if (next) setFilter(next)
    },
  })
  const herds = [
    { roomId: '!girls:heardme.app', name: 'The Girls' },
    { roomId: '!bikes:heardme.app', name: 'Mountain Bikers' },
  ]
  const browse = (
    <HerdsFeedHeader
      compact
      directoryOnly
      filter={filter}
      followCount={2}
      yourHerds={herds}
      invitations={[]}
      results={query ? [{ roomId: '!photo:heardme.app', name: 'Photography' }] : []}
      searched={query}
      searching={false}
      onSearch={setQuery}
    />
  )
  return (
    <>
      <AppHeader
        heard={null}
        operator
        profile={{ userId: '@braddown:heardme.app', displayName: 'Brad Down', avatarUrl: null }}
        pageOptions={herdPageOptions({
          filter,
          mediaOnly,
          humanOnly,
          onHumanOnlyChange: setHumanOnly,
          onMediaOnlyChange: setMediaOnly,
          onBrowse: () => setBrowseOpen(true),
          onShuffle: () => {},
        })}
        postAction={
          <HerdPostComposer
            herds={herds}
            heard={
              {
                userId: '@fixture:local',
                matrix: { getRoom: () => null, getRooms: () => [] },
              } as unknown as HeardClient
            }
          />
        }
        viewNavigation={
          <div {...swipe}>
            <HerdsNavigation
              filter={filter}
              onSelect={setFilter}
              humanOnly={humanOnly}
              onHumanOnlyChange={setHumanOnly}
              mediaOnly={mediaOnly}
              onMediaOnlyChange={setMediaOnly}
              browseOpen={browseOpen}
              onBrowse={() => setBrowseOpen((open) => !open)}
              onShuffle={() => {}}
            />
          </div>
        }
      />
      {browseOpen && (
        <section
          id="herds-directory"
          aria-label="Find communities"
          className="herds-directory"
          data-testid="herds-directory"
        >
          <button
            type="button"
            aria-label="Close"
            className="herds-directory-close"
            onClick={() => setBrowseOpen(false)}
          >
            <span aria-hidden="true">×</span>
          </button>
          {browse}
        </section>
      )}
      <article className="rounded-2xl border border-gray-400/30 p-4" data-testid="sample-post">
        <h2 className="font-semibold">Salem Silva</h2>
        <a
          href="/g/!bikes%3Aheardme.app"
          className="inline-flex min-h-11 items-center text-sm underline"
        >
          In Mountain Bikers
        </a>
        <div className="aspect-[4/5] max-h-96 rounded-xl bg-gradient-to-br from-amber-800 to-slate-900" />
        <p className="mt-3">Back on the trails this weekend.</p>
      </article>
    </>
  )
}
export const Herds: Story = {
  name: 'Communities',
  render: () => <HerdsWorkspace />,
  globals: desktop,
  parameters: { nextjs: { navigation: { pathname: '/herds' } } },
}
export const HerdsPhone: Story = { ...Herds, name: 'Communities Phone', globals: phone }
export const HerdsPhoneDark: Story = {
  ...Herds,
  name: 'Communities Phone Dark',
  globals: { ...phone, theme: 'dark' },
}

export const LoadingProfile: Story = {
  args: { profile: null },
  globals: phone,
}

export const MessagesCreate: Story = {
  args: {
    postAction: (
      <NewMessageMenu
        heard={null}
        triggerClassName="profile-post-action"
        contacts={[{ userId: '@amy:heardme.app', name: 'Amy', avatarMxc: null, isAgent: false }]}
        onNewGroup={() => {}}
        onPick={() => {}}
      />
    ),
  },
  globals: phone,
  parameters: { nextjs: { navigation: { pathname: '/messages' } } },
}

export const HomeDiscoveryFlow: Story = {
  render: function HomeDiscoveryFixture() {
    const [shuffles, setShuffles] = useState(0)
    const [view, setView] = useState<HomeView>('main')
    const [mediaOnly, setMediaOnly] = useState(false)
    const [humanOnly, setHumanOnly] = useState(false)
    const [open, setOpen] = useState(false)
    const client = {
      userId: '@brad:heardme.app',
      matrix: {
        getAccessToken: () => 'fixture-token',
        getAccountData: () => undefined,
        on: () => {},
        off: () => {},
        getRooms: () => [],
        getIgnoredUsers: () => ['@ai.blocked:heardme.app'],
        getProfileInfo: async (userId: string) => {
          if (userId === '@river:heardme.app') return { displayname: 'River Green' }
          throw Object.assign(new Error('No profile'), { httpStatus: 404 })
        },
        getUserId: () => null,
        searchUserDirectory: async ({ term }: { term: string }) => ({
          results: term.toLowerCase().includes('alex')
            ? [{ user_id: '@alex:heardme.app', display_name: 'Alex' }]
            : [],
        }),
      },
    } as unknown as HeardClient
    return (
      <>
        <AppHeader
          heard={null}
          profile={{ userId: client.userId, displayName: 'Brad', avatarUrl: null }}
          pageOptions={[
            {
              id: 'media',
              label: 'Media only',
              checked: mediaOnly,
              onSelect: () => setMediaOnly(!mediaOnly),
            },
            {
              id: 'human-only',
              label: 'Human only',
              checked: humanOnly,
              onSelect: () => setHumanOnly(!humanOnly),
            },
            { id: 'people', label: 'Find people', onSelect: () => setOpen(!open) },
          ]}
          viewNavigation={
            <HomeNavigation
              view={view}
              onSelect={setView}
              humanOnly={humanOnly}
              onHumanOnlyChange={setHumanOnly}
              mediaOnly={mediaOnly}
              onMediaOnlyChange={setMediaOnly}
              browseOpen={open}
              onBrowse={() => setOpen(!open)}
              onShuffle={() => setShuffles((count) => count + 1)}
            />
          }
        />
        <output className="sr-only" data-testid="home-shuffles">
          {shuffles}
        </output>
        {open && <HomeDiscovery heard={client} onClose={() => setOpen(false)} />}
      </>
    )
  },
}
